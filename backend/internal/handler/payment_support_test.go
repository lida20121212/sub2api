//go:build unit

package handler

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"entgo.io/ent/dialect"
	entsql "entgo.io/ent/dialect/sql"
	dbent "github.com/Wei-Shaw/sub2api/ent"
	"github.com/Wei-Shaw/sub2api/ent/enttest"
	"github.com/Wei-Shaw/sub2api/internal/config"
	"github.com/Wei-Shaw/sub2api/internal/payment"
	"github.com/Wei-Shaw/sub2api/internal/server/middleware"
	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

func TestSupportContactRequiresOwnCompletedBalanceRecharge(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tc := range []struct {
		name, status, orderType                                     string
		balance, paid                                               float64
		otherUser, noOrder, missingPaid, missingCompleted, eligible bool
	}{
		{name: "new user", noOrder: true},
		{name: "administrator grant or redeemed balance", noOrder: true, balance: 100},
		{name: "completed recharge with consumed balance", status: "COMPLETED", orderType: "balance", paid: 1, eligible: true},
		{name: "another user recharge", status: "COMPLETED", orderType: "balance", paid: 10, otherUser: true},
		{name: "subscription purchase", status: "COMPLETED", orderType: "subscription", paid: 10},
		{name: "zero payment", status: "COMPLETED", orderType: "balance", paid: 0},
		{name: "payment processing", status: "PAID", orderType: "balance", paid: 10},
		{name: "recharging", status: "RECHARGING", orderType: "balance", paid: 10},
		{name: "failed", status: "FAILED", orderType: "balance", paid: 10},
		{name: "cancelled", status: "CANCELLED", orderType: "balance", paid: 10},
		{name: "expired", status: "EXPIRED", orderType: "balance", paid: 10},
		{name: "refunded", status: "REFUNDED", orderType: "balance", paid: 10},
		{name: "missing paid proof", status: "COMPLETED", orderType: "balance", paid: 10, missingPaid: true},
		{name: "missing completion proof", status: "COMPLETED", orderType: "balance", paid: 10, missingCompleted: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			db, err := sql.Open("sqlite", fmt.Sprintf("file:support_%s?mode=memory&cache=shared", tc.name))
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			_, err = db.Exec("PRAGMA foreign_keys = ON")
			require.NoError(t, err)
			client := enttest.NewClient(t, enttest.WithOptions(dbent.Driver(entsql.OpenDB(dialect.SQLite, db))))
			t.Cleanup(func() { _ = client.Close() })
			user, err := client.User.Create().SetEmail("support-unit@example.com").SetPasswordHash("hash").SetBalance(tc.balance).Save(ctx)
			require.NoError(t, err)
			if !tc.noOrder {
				owner := user.ID
				if tc.otherUser {
					other, err := client.User.Create().SetEmail("other-support-unit@example.com").SetPasswordHash("hash").Save(ctx)
					require.NoError(t, err)
					owner = other.ID
				}
				order := client.PaymentOrder.Create().SetUserID(owner).SetUserEmail("support-unit@example.com").SetUserName("support-unit").SetAmount(10).SetPayAmount(tc.paid).SetClientIP("127.0.0.1").SetSrcHost("support-unit.example.com").SetRechargeCode("SUPPORT-TEST").SetPaymentType(payment.TypeAlipay).SetPaymentTradeNo("support-test").SetOrderType(tc.orderType).SetStatus(tc.status).SetExpiresAt(time.Now().Add(time.Hour))
				if !tc.missingPaid {
					order.SetPaidAt(time.Now())
				}
				if !tc.missingCompleted {
					order.SetCompletedAt(time.Now())
				}
				_, err := order.Save(ctx)
				require.NoError(t, err)
			}
			settings := service.NewSettingService(&settingHandlerPublicRepoStub{values: map[string]string{service.SettingKeyContactInfo: "private-unit-contact"}}, &config.Config{})
			paymentSvc := service.NewPaymentService(client, payment.NewRegistry(), nil, nil, nil, nil, nil, nil, nil)
			h := NewPaymentHandler(paymentSvc, nil).SupportContact(settings)
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/user/support-contact?user_id=999", nil)
			c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: user.ID})
			h(c)
			require.Equal(t, http.StatusOK, w.Code)
			require.Equal(t, "private, no-store", w.Header().Get("Cache-Control"))
			var result struct {
				Data struct {
					Eligible bool   `json:"eligible"`
					Contact  string `json:"contact_info"`
				} `json:"data"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &result))
			require.Equal(t, tc.eligible, result.Data.Eligible)
			if tc.eligible {
				require.Equal(t, "private-unit-contact", result.Data.Contact)
			} else {
				require.Empty(t, result.Data.Contact)
				require.NotContains(t, w.Body.String(), "private-unit-contact")
			}
		})
	}
}

func TestSupportContactRejectsAnonymous(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/user/support-contact", nil)
	NewPaymentHandler(nil, nil).SupportContact(nil)(c)
	require.Equal(t, http.StatusUnauthorized, w.Code)
}

func TestPublicSettingsNeverDiscloseSupportContact(t *testing.T) {
	settings := service.NewSettingService(&settingHandlerPublicRepoStub{values: map[string]string{service.SettingKeyContactInfo: "private-unit-contact"}}, &config.Config{})
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/settings/public", nil)
	NewSettingHandler(settings, "test").GetPublicSettings(c)
	require.Equal(t, http.StatusOK, w.Code)
	require.NotContains(t, w.Body.String(), "private-unit-contact")
	require.Contains(t, w.Body.String(), `"contact_info":""`)
	payload, err := settings.GetPublicSettingsForInjection(context.Background())
	require.NoError(t, err)
	raw, err := json.Marshal(payload)
	require.NoError(t, err)
	require.NotContains(t, string(raw), "private-unit-contact")
	require.Contains(t, string(raw), `"contact_info":""`)
	// Private storage is preserved for authenticated eligible users/admin editing.
	contact, err := settings.GetSupportContact(context.Background())
	require.NoError(t, err)
	require.Equal(t, "private-unit-contact", contact)
}
