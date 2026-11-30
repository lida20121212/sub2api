package service

import (
	"context"
	"github.com/Wei-Shaw/sub2api/ent/paymentorder"
)

// HasCompletedBalanceRecharge checks persisted payment history, never the mutable
// account balance, grants, redemption codes, subscriptions, or a browser claim.
func (s *PaymentService) HasCompletedBalanceRecharge(ctx context.Context, userID int64) (bool, error) {
	if userID <= 0 {
		return false, nil
	}
	return s.entClient.PaymentOrder.Query().Where(
		paymentorder.UserIDEQ(userID),
		paymentorder.OrderTypeEQ("balance"),
		paymentorder.StatusEQ(OrderStatusCompleted),
		paymentorder.PaidAtNotNil(),
		paymentorder.CompletedAtNotNil(),
		paymentorder.PayAmountGT(0),
	).Exist(ctx)
}

// GetSupportContact reads the administrator's private contact setting. Call only
// after checking the authenticated user's completed recharge history.
func (s *SettingService) GetSupportContact(ctx context.Context) (string, error) {
	values, err := s.settingRepo.GetMultiple(ctx, []string{SettingKeyContactInfo})
	if err != nil {
		return "", err
	}
	return values[SettingKeyContactInfo], nil
}
