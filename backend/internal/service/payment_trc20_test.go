//go:build unit

package service

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"

	dbent "github.com/Wei-Shaw/sub2api/ent"
	"github.com/Wei-Shaw/sub2api/internal/payment"
	"github.com/Wei-Shaw/sub2api/internal/payment/trc20"
	"github.com/stretchr/testify/require"
)

func TestNativeTRC20SecretEncryptionAndMasking(t *testing.T) {
	cfg := map[string]string{"addresses": trc20.Contract, "trongridApiKey": "local-test-only-api-key", "currency": "USD"}
	service := NewPaymentConfigService(nil, nil, []byte("0123456789abcdef0123456789abcdef"))
	stored, err := service.encryptConfig(cfg)
	require.NoError(t, err)
	require.NotContains(t, stored, cfg["trongridApiKey"])
	require.False(t, json.Valid([]byte(stored)))
	restored, err := service.decryptConfig(stored)
	require.NoError(t, err)
	require.Equal(t, cfg, restored)
	masked, err := service.decryptAndMaskConfig(payment.TypeUSDTTRC20, stored)
	require.NoError(t, err)
	require.NotContains(t, masked, "trongridApiKey")
	require.Equal(t, trc20.Contract, masked["addresses"])
	noKey := NewPaymentConfigService(nil, nil, nil)
	_, err = noKey.encryptConfig(cfg)
	require.ErrorContains(t, err, "TOTP_ENCRYPTION_KEY")
	// Existing fiat config behavior remains unchanged.
	plain, err := noKey.encryptConfig(map[string]string{"pid": "merchant", "pkey": "existing-fiat-test"})
	require.NoError(t, err)
	require.True(t, json.Valid([]byte(plain)))
}
func TestNativeTRC20MaskedUpdatePreservesSecret(t *testing.T) {
	ctx := context.Background()
	client := newPaymentConfigServiceTestClient(t)
	s := NewPaymentConfigService(client, nil, []byte("0123456789abcdef0123456789abcdef"))
	cfg := map[string]string{"addresses": trc20.Contract, "trongridApiKey": "old-local-test-key"}
	stored, err := s.encryptConfig(cfg)
	require.NoError(t, err)
	instance, err := client.PaymentProviderInstance.Create().SetProviderKey(payment.TypeUSDTTRC20).SetName("native draft").SetConfig(stored).SetSupportedTypes(payment.TypeUSDTTRC20).SetEnabled(false).Save(ctx)
	require.NoError(t, err)
	updated, err := s.UpdateProviderInstance(ctx, instance.ID, UpdateProviderInstanceRequest{Config: map[string]string{"trongridApiKey": ""}})
	require.NoError(t, err)
	restored, err := s.decryptConfig(updated.Config)
	require.NoError(t, err)
	require.Equal(t, cfg["trongridApiKey"], restored["trongridApiKey"])
	require.True(t, isSensitiveProviderConfigField(payment.TypeUSDTTRC20, "TRONGRIDAPIKEY"))
	require.True(t, hasPendingOrderProtectedConfigChange(payment.TypeUSDTTRC20, cfg, map[string]string{"addresses": "changed", "trongridApiKey": cfg["trongridApiKey"]}))
}
func TestNativeTRC20RecoveryStatusScope(t *testing.T) {
	native, easy := payment.TypeUSDTTRC20, payment.TypeEasyPay
	for _, status := range []string{OrderStatusCancelled, OrderStatusFailed} {
		require.True(t, canVerifyNativeOrPendingOrder(&dbent.PaymentOrder{ProviderKey: &native, Status: status}))
		require.False(t, canVerifyNativeOrPendingOrder(&dbent.PaymentOrder{ProviderKey: &easy, PaymentType: native, Status: status}), "EasyPay alias must retain its own lifecycle")
	}
	for _, status := range []string{OrderStatusRefunding, OrderStatusRefunded, OrderStatusCompleted} {
		require.False(t, canVerifyNativeOrPendingOrder(&dbent.PaymentOrder{ProviderKey: &native, Status: status}))
	}
}
func TestNativeTRC20PublicSnapshotAndBalanceOnlyMetadata(t *testing.T) {
	native := payment.TypeUSDTTRC20
	order := &dbent.PaymentOrder{ProviderKey: &native, PaymentTradeNo: strings.Repeat("a", 64), ProviderSnapshot: map[string]any{"crypto_payment": map[string]any{"network": "TRC20", "asset": "USDT", "address": trc20.Contract, "exact_amount": "1.003217", "credit_amount": "1.00", "expires_at": "2026-11-26T00:00:00Z"}}}
	info := PaymentOrderCrypto(order)
	require.NotNil(t, info)
	require.Equal(t, "1.003217", info.ExactAmount)
	require.Equal(t, "1.00", info.CreditAmount)
	require.Equal(t, order.PaymentTradeNo, info.TransactionID)
	alias := payment.TypeEasyPay
	order.ProviderKey = &alias
	order.PaymentType = native
	require.Nil(t, PaymentOrderCrypto(order))
	require.Equal(t, "USD", paymentProviderConfigCurrency(native, nil))
	require.Equal(t, payment.DefaultPaymentCurrency, paymentProviderConfigCurrency(alias, nil))
	require.True(t, nativeTRC20Instances([]*dbent.PaymentProviderInstance{{ProviderKey: native}}))
	require.False(t, nativeTRC20Instances([]*dbent.PaymentProviderInstance{{ProviderKey: alias, SupportedTypes: native}}))
	s := NewPaymentConfigService(nil, nil, nil)
	_, err := s.CreateProviderInstance(context.Background(), CreateProviderInstanceRequest{ProviderKey: native, RefundEnabled: true})
	require.ErrorContains(t, err, "refund")
}

func nativeTRC20FulfillmentFixture(t *testing.T, status string) (*PaymentService, *dbent.PaymentOrder, *float64) {
	t.Helper()
	ctx := context.Background()
	client := newPaymentConfigServiceTestClient(t)
	ensurePaymentAuditOrderActionUniqueIndex(t, ctx, client)
	_, err := client.ExecContext(ctx, `CREATE TABLE payment_trc20_intents(order_id INTEGER PRIMARY KEY,out_trade_no TEXT,provider_instance_id TEXT,address TEXT,network TEXT,contract TEXT,expected_units INTEGER,base_amount TEXT,credit_amount TEXT,created_at DATETIME,expires_at DATETIME,state TEXT,transaction_id TEXT,event_index INTEGER,paid_at DATETIME)`)
	require.NoError(t, err)
	user, err := client.User.Create().SetEmail("trc20-unit@example.com").SetPasswordHash("hash").SetUsername("native-test").Save(ctx)
	require.NoError(t, err)
	cfgData, err := json.Marshal(map[string]string{"addresses": trc20.Contract, "trongridApiKey": "local-test-only"})
	require.NoError(t, err)
	instance, err := client.PaymentProviderInstance.Create().SetProviderKey(payment.TypeUSDTTRC20).SetName("Native").SetConfig(string(cfgData)).SetSupportedTypes(payment.TypeUSDTTRC20).SetEnabled(false).Save(ctx)
	require.NoError(t, err)
	created := time.Now().Add(-40 * time.Minute).UTC().Truncate(time.Millisecond)
	expires := created.Add(30 * time.Minute)
	instanceID := strconv.FormatInt(instance.ID, 10)
	order, err := client.PaymentOrder.Create().SetUserID(user.ID).SetUserEmail(user.Email).SetUserName(user.Username).SetAmount(1).SetPayAmount(1).SetFeeRate(0).SetRechargeCode("TRC20-UNIT-REDEEM").SetOutTradeNo("trc20-unit-order").SetPaymentType(payment.TypeUSDTTRC20).SetPaymentTradeNo("").SetOrderType(payment.OrderTypeBalance).SetStatus(status).SetExpiresAt(expires).SetCreatedAt(created).SetUpdatedAt(expires).SetClientIP("127.0.0.1").SetSrcHost("test.local").SetProviderInstanceID(instanceID).SetProviderKey(payment.TypeUSDTTRC20).SetProviderSnapshot(map[string]any{"provider_key": payment.TypeUSDTTRC20, "provider_instance_id": instanceID, "currency": "USD"}).Save(ctx)
	require.NoError(t, err)
	_, err = client.ExecContext(ctx, `INSERT INTO payment_trc20_intents VALUES($1,$2,$3,$4,'TRC20',$4,1003217,'1.00','1.00',$5,$6,'confirmed',$7,0,$8)`, order.ID, order.OutTradeNo, instanceID, trc20.Contract, created, expires, strings.Repeat("a", 64), created.Add(time.Minute))
	require.NoError(t, err)
	credited := new(float64)
	repo := &mockUserRepo{getByIDUser: &User{ID: user.ID, Email: user.Email, Balance: 0}}
	repo.updateBalanceFn = func(_ context.Context, id int64, amount float64) error {
		require.Equal(t, user.ID, id)
		*credited += amount
		return nil
	}
	redeem := NewRedeemService(&paymentFulfillmentRedeemRepo{}, repo, nil, nil, nil, client, nil, nil)
	s := &PaymentService{entClient: client, registry: payment.NewRegistry(), loadBalancer: payment.NewDefaultLoadBalancer(client, nil), redeemService: redeem, userRepo: repo}
	return s, order, credited
}
func TestNativeTRC20LateConfirmedPaymentCreditsBaseOnlyOnce(t *testing.T) {
	s, order, credited := nativeTRC20FulfillmentFixture(t, OrderStatusExpired)
	ctx := context.Background()
	notification := &payment.PaymentNotification{OrderID: order.OutTradeNo, TradeNo: strings.Repeat("a", 64), Amount: 1, Status: payment.NotificationStatusSuccess}
	require.NoError(t, s.HandlePaymentNotification(ctx, notification, payment.TypeUSDTTRC20))
	require.Equal(t, 1.0, *credited, "identifying suffix must not increase balance")
	require.NoError(t, s.HandlePaymentNotification(ctx, notification, payment.TypeUSDTTRC20))
	require.Equal(t, 1.0, *credited)
	reloaded, err := s.entClient.PaymentOrder.Get(ctx, order.ID)
	require.NoError(t, err)
	require.Equal(t, OrderStatusCompleted, reloaded.Status)
}
func TestNativeTRC20ConfirmedReplayPrecedesSlowChainScan(t *testing.T) {
	s, order, credited := nativeTRC20FulfillmentFixture(t, OrderStatusPaid)
	ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
	defer cancel()
	called := false
	recovered, err := s.reconcileTRC20PaymentsWithScan(ctx, func(ctx context.Context, _ []*trc20.Intent) error {
		called = true
		require.Equal(t, 1.0, *credited, "confirmed funds must fulfill before network scan begins")
		<-ctx.Done()
		return ctx.Err()
	})
	require.True(t, called)
	require.Error(t, err)
	require.Equal(t, 1, recovered)
	require.Equal(t, 1.0, *credited)
	reloaded, err := s.entClient.PaymentOrder.Get(context.Background(), order.ID)
	require.NoError(t, err)
	require.Equal(t, OrderStatusCompleted, reloaded.Status)
}
func TestNativeTRC20UnprovenNotificationCannotCredit(t *testing.T) {
	s, order, credited := nativeTRC20FulfillmentFixture(t, OrderStatusPending)
	_, err := s.entClient.ExecContext(context.Background(), `UPDATE payment_trc20_intents SET state='pending',transaction_id=NULL,event_index=NULL,paid_at=NULL`)
	require.NoError(t, err)
	err = s.HandlePaymentNotification(context.Background(), &payment.PaymentNotification{OrderID: order.OutTradeNo, TradeNo: strings.Repeat("a", 64), Amount: 1, Status: payment.NotificationStatusSuccess}, payment.TypeUSDTTRC20)
	require.Error(t, err)
	require.Zero(t, *credited)
}
