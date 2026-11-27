package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	dbent "github.com/Wei-Shaw/sub2api/ent"
	"github.com/Wei-Shaw/sub2api/ent/paymentproviderinstance"
	"github.com/Wei-Shaw/sub2api/internal/payment"
	"github.com/Wei-Shaw/sub2api/internal/payment/provider"
	"github.com/Wei-Shaw/sub2api/internal/payment/trc20"
)

func (s *PaymentService) createRuntimePaymentProvider(key, id string, cfg map[string]string) (payment.Provider, error) {
	if key == payment.TypeUSDTTRC20 {
		return provider.NewTRC20(id, cfg, trc20.NewSQLStore(s.entClient))
	}
	return provider.CreateProvider(key, id, cfg)
}
func nativeTRC20Instances(instances []*dbent.PaymentProviderInstance) bool {
	if len(instances) == 0 {
		return false
	}
	for _, i := range instances {
		if i.ProviderKey != payment.TypeUSDTTRC20 {
			return false
		}
	}
	return true
}
func isNativeTRC20Order(o *dbent.PaymentOrder) bool {
	return o != nil && strings.TrimSpace(psStringValue(o.ProviderKey)) == payment.TypeUSDTTRC20
}

func canVerifyNativeOrPendingOrder(o *dbent.PaymentOrder) bool {
	if o == nil {
		return false
	}
	return o.Status == OrderStatusPending || o.Status == OrderStatusExpired || (isNativeTRC20Order(o) && (o.Status == OrderStatusCancelled || o.Status == OrderStatusFailed))
}

// PaymentOrderIsNativeCrypto is safe for anonymous status projections.
func PaymentOrderIsNativeCrypto(o *dbent.PaymentOrder) bool { return isNativeTRC20Order(o) }

// PaymentOrderCrypto projects only the non-sensitive immutable checkout fields.
func PaymentOrderCrypto(o *dbent.PaymentOrder) *payment.CryptoPaymentInfo {
	if !isNativeTRC20Order(o) {
		return nil
	}
	raw, ok := o.ProviderSnapshot["crypto_payment"].(map[string]any)
	if !ok {
		return nil
	}
	value := func(k string) string { s, _ := raw[k].(string); return s }
	if value("network") != trc20.Network || value("asset") != trc20.Asset || value("address") == "" || value("exact_amount") == "" {
		return nil
	}
	info := &payment.CryptoPaymentInfo{Network: trc20.Network, Asset: trc20.Asset, Address: value("address"), ExactAmount: value("exact_amount"), CreditAmount: value("credit_amount"), ExpiresAt: value("expires_at")}
	if len(o.PaymentTradeNo) == 64 {
		info.TransactionID = o.PaymentTradeNo
	}
	return info
}
func (s *PaymentService) validateTRC20Confirmation(ctx context.Context, o *dbent.PaymentOrder, tx string, paid float64) error {
	i, err := trc20.NewSQLStore(s.entClient).Get(ctx, o.OutTradeNo)
	if err != nil {
		return fmt.Errorf("TRC20 confirmation unavailable: %w", err)
	}
	if i.OrderID != o.ID || i.State != "confirmed" || i.TransactionID != tx || i.PaidAt.Before(i.CreatedAt) || i.PaidAt.After(i.ExpiresAt) {
		return errors.New("TRC20 payment requires a persisted verified solidified event")
	}
	base, err := strconv.ParseFloat(i.BaseAmount, 64)
	if err != nil || base != paid || base != o.PayAmount {
		return errors.New("TRC20 accounting snapshot mismatch")
	}
	return nil
}

// All confirmed-but-unfulfilled intents are retried, including PAID/RECHARGING
// after a process crash. The existing fulfillment lease/redeem code owns credit.
func (s *PaymentService) reconcileTRC20Payments(ctx context.Context) (int, error) {
	return s.reconcileTRC20PaymentsWithScan(ctx, nil)
}
func (s *PaymentService) reconcileTRC20PaymentsWithScan(ctx context.Context, scan func(context.Context, []*trc20.Intent) error) (int, error) {
	if s.entClient == nil {
		return 0, nil
	}
	instances, err := s.entClient.PaymentProviderInstance.Query().Where(paymentproviderinstance.ProviderKeyEQ(payment.TypeUSDTTRC20)).All(ctx)
	if err != nil {
		return 0, err
	}
	store := trc20.NewSQLStore(s.entClient)
	recovered := 0
	var errs []error
	var all []*trc20.Intent
	var scanner *provider.TRC20
	for _, instance := range instances {
		id := strconv.FormatInt(instance.ID, 10)
		intents, err := store.List(ctx, id, time.Now())
		if err != nil {
			errs = append(errs, err)
			continue
		}
		if len(intents) == 0 {
			continue
		}
		all = append(all, intents...)
		if scanner == nil {
			runtime, err := s.createProviderFromInstance(ctx, instance)
			if err != nil {
				errs = append(errs, err)
				continue
			}
			scanner, _ = runtime.(*provider.TRC20)
		}
	}
	// Fulfill durable confirmations before any network work, so upstream
	// timeouts cannot starve already-confirmed crash recovery.
	replayed := map[string]bool{}
	replay := func(intent *trc20.Intent) {
		if intent.State != "confirmed" || replayed[intent.OutTradeNo] {
			return
		}
		replayed[intent.OutTradeNo] = true
		amount, err := strconv.ParseFloat(intent.BaseAmount, 64)
		if err != nil {
			errs = append(errs, err)
			return
		}
		err = s.HandlePaymentNotification(ctx, &payment.PaymentNotification{OrderID: intent.OutTradeNo, TradeNo: intent.TransactionID, Amount: amount, Status: payment.NotificationStatusSuccess}, payment.TypeUSDTTRC20)
		if err != nil {
			errs = append(errs, err)
		} else {
			recovered++
		}
	}
	for _, intent := range all {
		replay(intent)
	}
	if scan != nil {
		if err := scan(ctx, all); err != nil {
			errs = append(errs, err)
		}
	} else if scanner != nil {
		if err := scanner.Scan(ctx, all); err != nil {
			errs = append(errs, err)
		}
	}
	for _, intent := range all {
		if replayed[intent.OutTradeNo] {
			continue
		}
		saved, err := store.Get(ctx, intent.OutTradeNo)
		if err != nil {
			continue
		}
		replay(saved)
	}

	return recovered, errors.Join(errs...)
}

// Owner verification / signed resume provides a safe on-demand recovery path
// beyond the 24h automatic observation window. Slots are never recycled.
func (s *PaymentService) refreshTRC20Order(ctx context.Context, o *dbent.PaymentOrder) {
	if !isNativeTRC20Order(o) {
		return
	}
	store := trc20.NewSQLStore(s.entClient)
	i, err := store.Get(ctx, o.OutTradeNo)
	if err != nil || i.State == "confirmed" {
		return
	}
	p, err := s.getOrderProvider(ctx, o)
	if err != nil {
		return
	}
	if native, ok := p.(*provider.TRC20); ok {
		if err := native.Scan(ctx, []*trc20.Intent{i}); err != nil {
			slog.Warn("TRC20 order verification will retry", "orderID", o.ID, "error", err)
		}
	}
}
