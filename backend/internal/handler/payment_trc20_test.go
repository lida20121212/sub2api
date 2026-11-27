//go:build unit

package handler

import (
	"encoding/json"
	dbent "github.com/Wei-Shaw/sub2api/ent"
	"github.com/Wei-Shaw/sub2api/internal/payment"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestTRC20PublicStatusIdentifiesNativeWithoutLeakingPaymentDetails(t *testing.T) {
	native := payment.TypeUSDTTRC20
	o := &dbent.PaymentOrder{ProviderKey: &native, PaymentType: native, Status: payment.OrderStatusRecharging, Amount: 100, PayAmount: 100}
	result := buildPublicOrderVerifyResult(o)
	require.True(t, result.IsNativeCrypto)
	data, err := json.Marshal(result)
	require.NoError(t, err)
	require.Contains(t, string(data), `"is_native_crypto":true`)
	require.NotContains(t, string(data), `"amount"`)
	require.NotContains(t, string(data), `"address"`)
	alias := payment.TypeEasyPay
	o.ProviderKey = &alias
	result = buildPublicOrderVerifyResult(o)
	require.False(t, result.IsNativeCrypto)
	data, err = json.Marshal(result)
	require.NoError(t, err)
	require.NotContains(t, string(data), `is_native_crypto`)
}
