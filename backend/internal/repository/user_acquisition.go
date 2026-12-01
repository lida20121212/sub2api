package repository

import (
	"context"
	"fmt"

	dbent "github.com/Wei-Shaw/sub2api/ent"
	"github.com/Wei-Shaw/sub2api/internal/service"
)

// Use the same transaction as user creation and invitation consumption. Missing,
// expired and invalid attribution is simply unknown, never a reason to relabel
// an existing user or manufacture Google traffic.
func attachUserAcquisition(ctx context.Context, client *dbent.Client, userID int64) error {
	hash := service.AcquisitionTokenHashFromContext(ctx)
	if hash == "" {
		return nil
	}
	exec := txAwareSQLExecutor(ctx, nil, client)
	if exec == nil {
		return fmt.Errorf("registration attribution transaction unavailable")
	}
	_, err := exec.ExecContext(ctx, `INSERT INTO user_acquisition (user_id,visit_id)
SELECT $1,id FROM acquisition_visits WHERE token_hash=$2 AND expires_at>NOW() AND first_seen_at<=NOW()
ON CONFLICT (user_id) DO NOTHING`, userID, hash)
	return err
}
