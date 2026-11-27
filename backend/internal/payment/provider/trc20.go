package provider

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"
	"time"

	"github.com/Wei-Shaw/sub2api/internal/payment"
	"github.com/Wei-Shaw/sub2api/internal/payment/trc20"
)

type TRC20 struct {
	instanceID string
	addresses  []string
	store      trc20.Store
	client     *trc20.Client
	random     func(int64) (int64, error)
}

func NewTRC20(instanceID string, config map[string]string, store trc20.Store) (*TRC20, error) {
	addresses, err := trc20.ParseAddresses(config["addresses"])
	if err != nil {
		return nil, err
	}
	key := strings.TrimSpace(config["trongridApiKey"])
	if key == "" {
		return nil, errors.New("TronGrid API key is required to enable native TRC20")
	}
	if len(key) > 256 || strings.ContainsAny(key, "\r\n") {
		return nil, errors.New("invalid TronGrid API key")
	}
	if currency := strings.TrimSpace(config["currency"]); currency != "" && currency != "USD" {
		return nil, errors.New("native TRC20 accounting currency must be USD")
	}
	return &TRC20{instanceID: instanceID, addresses: addresses, store: store, client: trc20.NewClient(key), random: func(n int64) (int64, error) {
		v, e := rand.Int(rand.Reader, big.NewInt(n))
		if e != nil {
			return 0, e
		}
		return v.Int64(), nil
	}}, nil
}
func (p *TRC20) Name() string        { return "USDT (TRC20)" }
func (p *TRC20) ProviderKey() string { return payment.TypeUSDTTRC20 }
func (p *TRC20) SupportedTypes() []payment.PaymentType {
	return []payment.PaymentType{payment.TypeUSDTTRC20}
}
func (p *TRC20) CreatePayment(ctx context.Context, req payment.CreatePaymentRequest) (*payment.CreatePaymentResponse, error) {
	if p.store == nil {
		return nil, errors.New("TRC20 deposit store unavailable")
	}
	if req.OrderType != payment.OrderTypeBalance {
		return nil, errors.New("TRC20 supports balance recharge only")
	}
	if req.ExpiresAt.IsZero() || !req.ExpiresAt.After(time.Now()) || req.CreatedAt.IsZero() {
		return nil, errors.New("invalid TRC20 payment deadline")
	}
	base, err := trc20.ParseUnits(req.Amount)
	if err != nil || base%10000 != 0 || base > math.MaxInt64-9999 {
		return nil, errors.New("TRC20 base amount must be positive with at most two decimal places")
	}
	existing, err := p.store.Get(ctx, req.OrderID)
	if err == nil {
		if existing.InstanceID != p.instanceID {
			return nil, errors.New("TRC20 intent instance mismatch")
		}
		return trc20PaymentResponse(existing), nil
	}
	if !errors.Is(err, trc20.ErrNotFound) {
		return nil, err
	}
	for attempt := 0; attempt < 256; attempt++ {
		addressIndex, err := p.random(int64(len(p.addresses)))
		if err != nil {
			return nil, err
		}
		suffix, err := p.random(9999)
		if err != nil {
			return nil, err
		}
		i := &trc20.Intent{OutTradeNo: req.OrderID, InstanceID: p.instanceID, Address: p.addresses[addressIndex], Network: trc20.Network, Contract: trc20.Contract, ExpectedUnits: base + suffix + 1, BaseAmount: req.Amount, CreditAmount: req.CreditAmount, CreatedAt: req.CreatedAt, ExpiresAt: req.ExpiresAt, State: "pending"}
		created, err := p.store.TryCreate(ctx, i)
		if err != nil {
			return nil, err
		}
		if created {
			saved, err := p.store.Get(ctx, req.OrderID)
			if err != nil {
				return nil, err
			}
			return trc20PaymentResponse(saved), nil
		}
		// Another request for this order may have won; resume its immutable intent.
		if saved, err := p.store.Get(ctx, req.OrderID); err == nil {
			if saved.InstanceID != p.instanceID {
				return nil, errors.New("TRC20 intent instance mismatch")
			}
			return trc20PaymentResponse(saved), nil
		} else if !errors.Is(err, trc20.ErrNotFound) {
			return nil, err
		}
	}
	return nil, errors.New("TRC20 exact-amount allocation busy or exhausted; no slot was reused")
}
func trc20PaymentResponse(i *trc20.Intent) *payment.CreatePaymentResponse {
	return &payment.CreatePaymentResponse{TradeNo: i.OutTradeNo, QRCode: i.Address, Currency: "USD", ResultType: payment.CreatePaymentResultOrderCreated, CryptoPayment: &payment.CryptoPaymentInfo{Network: trc20.Network, Asset: trc20.Asset, Address: i.Address, ExactAmount: trc20.FormatUnits(i.ExpectedUnits), CreditAmount: i.CreditAmount, ExpiresAt: i.ExpiresAt.Format(time.RFC3339), TransactionID: i.TransactionID}}
}
func (p *TRC20) QueryOrder(ctx context.Context, ref string) (*payment.QueryOrderResponse, error) {
	if p.store == nil {
		return nil, errors.New("TRC20 deposit store unavailable")
	}
	i, err := p.store.Get(ctx, ref)
	if err != nil {
		return nil, err
	}
	if i.InstanceID != p.instanceID {
		return nil, errors.New("TRC20 intent instance mismatch")
	}
	result := &payment.QueryOrderResponse{TradeNo: ref, Status: payment.ProviderStatusPending}
	if i.State == "confirmed" {
		amount, err := strconv.ParseFloat(i.BaseAmount, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid TRC20 base snapshot")
		}
		result.TradeNo = i.TransactionID
		result.Status = payment.ProviderStatusPaid
		result.Amount = amount
		result.PaidAt = i.PaidAt.Format(time.RFC3339)
	}
	return result, nil
}
func (p *TRC20) VerifyNotification(context.Context, string, map[string]string) (*payment.PaymentNotification, error) {
	return nil, errors.New("native TRC20 rejects public payment callbacks")
}
func (p *TRC20) Refund(context.Context, payment.RefundRequest) (*payment.RefundResponse, error) {
	return nil, errors.New("native TRC20 refunds require manual handling; automatic refunds are unsupported")
}
func (p *TRC20) Scan(ctx context.Context, intents []*trc20.Intent) error {
	return (&trc20.Scanner{Client: p.client, Store: p.store}).Scan(ctx, intents, time.Now())
}
