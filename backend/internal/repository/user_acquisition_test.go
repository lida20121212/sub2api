//go:build unit

package repository

import (
	"context"
	"strings"
	"testing"

	"entgo.io/ent/dialect"
	entsql "entgo.io/ent/dialect/sql"
	"github.com/DATA-DOG/go-sqlmock"
	dbent "github.com/Wei-Shaw/sub2api/ent"
	"github.com/Wei-Shaw/sub2api/internal/service"
	"github.com/stretchr/testify/require"
)

func TestAcquisitionMappingUsesRegistrationTransactionAndCanRollback(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	defer db.Close()
	client := dbent.NewClient(dbent.Driver(entsql.OpenDB(dialect.Postgres, db)))
	mock.ExpectBegin()
	tx, err := client.Tx(context.Background())
	require.NoError(t, err)
	token := strings.Repeat("12", 32)
	ctx := dbent.NewTxContext(service.WithAcquisitionToken(context.Background(), token), tx)
	mock.ExpectExec("INSERT INTO user_acquisition .*SELECT .*expires_at>NOW\\(\\).*ON CONFLICT \\(user_id\\) DO NOTHING").WithArgs(int64(12), service.AcquisitionTokenHash(token)).WillReturnResult(sqlmock.NewResult(0, 1))
	require.NoError(t, attachUserAcquisition(ctx, tx.Client(), 12))
	mock.ExpectRollback()
	require.NoError(t, tx.Rollback())
	require.NoError(t, mock.ExpectationsWereMet())
}
func TestAcquisitionInvalidTokenDoesNotChangeSignupOrRequireDatabase(t *testing.T) {
	require.NoError(t, attachUserAcquisition(context.Background(), nil, 1))
	require.NoError(t, attachUserAcquisition(service.WithAcquisitionToken(context.Background(), "invalid"), nil, 1))
}
