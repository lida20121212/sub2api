//go:build unit

package service

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
)

func TestAcquisitionTokenPrivacyAndValidation(t *testing.T) {
	token := strings.Repeat("ab", 32)
	hash := AcquisitionTokenHash(token)
	require.Len(t, hash, 64)
	require.NotEqual(t, token, hash)
	require.Equal(t, hash, AcquisitionTokenHashFromContext(WithAcquisitionToken(context.Background(), token)))
	for _, bad := range []string{"", strings.Repeat("A", 64), strings.Repeat("a", 63), token + "?email=x", strings.Repeat("g", 64), " " + token} {
		require.Empty(t, AcquisitionTokenHash(bad))
		require.Empty(t, AcquisitionTokenHashFromContext(WithAcquisitionToken(context.Background(), bad)))
	}
	for _, source := range []string{"google_organic", "other_search", "referral", "direct"} {
		require.True(t, ValidAcquisitionVisit(source, "/"))
	}
	require.False(t, ValidAcquisitionVisit("google_organic", "/?q=secret"))
	require.False(t, ValidAcquisitionVisit("google_organic", "https://evil.test/"))
	require.False(t, ValidAcquisitionVisit("Google", "/"))
}
func TestAcquisitionOriginIsOptInAndExact(t *testing.T) {
	for _, bad := range []string{"", "http://qiaoluapi.com", "https://name:password@qiaoluapi.com", "https://qiaoluapi.com/path", "https://qiaoluapi.com/?x=1", "https://qiaoluapi.com/#x"} {
		require.Empty(t, acquisitionOrigin(bad))
	}
	t.Setenv("ACQUISITION_SITE_ORIGIN", "https://qiaoluapi.com/")
	svc := NewAcquisitionService(nil)
	require.True(t, svc.AllowsOrigin("https://qiaoluapi.com"))
	for _, bad := range []string{"", "null", "https://qiaoluapi.com.evil.test", "http://qiaoluapi.com", "https://www.qiaoluapi.com"} {
		require.False(t, svc.AllowsOrigin(bad))
	}
}
func TestAcquisitionIngestionIsIdempotentAndDoesNotPersistRawToken(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	defer db.Close()
	svc := &AcquisitionService{db: db}
	token := strings.Repeat("12", 32)
	hash := AcquisitionTokenHash(token)
	for i := 0; i < 2; i++ {
		mock.ExpectExec("INSERT INTO acquisition_visits .*ON CONFLICT \\(token_hash\\) DO NOTHING").WithArgs(hash, "google_organic", "/guides/claude-code/").WillReturnResult(sqlmock.NewResult(1, int64(1-i)))
		require.NoError(t, svc.RecordVisit(context.Background(), token, "google_organic", "/guides/claude-code/"))
	}
	mock.ExpectExec("UPDATE acquisition_visits .*expires_at>NOW\\(\\).*register_clicked_at IS NULL").WithArgs(hash, "guide_next").WillReturnResult(sqlmock.NewResult(0, 1))
	require.NoError(t, svc.RecordClick(context.Background(), token, "guide_next"))
	require.ErrorIs(t, svc.RecordVisit(context.Background(), token, "google_organic", "/?password=secret"), ErrAcquisitionInput)
	require.ErrorIs(t, svc.RecordClick(context.Background(), token, "secret user data"), ErrAcquisitionInput)
	require.NoError(t, mock.ExpectationsWereMet())
}
func TestAcquisitionReportUsesConsistentSnapshotAndDistinctVisitMetrics(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	defer db.Close()
	svc := &AcquisitionService{db: db}
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0)
	mock.ExpectBegin()
	mock.ExpectQuery(regexp.QuoteMeta(acquisitionReportSQL)).WithArgs(start, end).WillReturnRows(sqlmock.NewRows([]string{"source", "landing", "visits", "clicks", "accounts", "registered_visits", "payers", "paid_visits", "orders", "credited"}).AddRow("google_organic", "/", 3, 2, 4, 2, 3, 1, 5, 62.5).AddRow("direct", "/guides/base-url/", 2, 0, 0, 0, 0, 0, 0, 0))
	mock.ExpectQuery("SELECT COUNT\\(\\*\\) FROM users u LEFT JOIN user_acquisition").WithArgs(start, end).WillReturnRows(sqlmock.NewRows([]string{"count"}).AddRow(7))
	mock.ExpectCommit()
	report, err := svc.Report(context.Background(), start, end, "UTC")
	require.NoError(t, err)
	require.Equal(t, int64(5), report.Totals.Visits)
	require.Equal(t, int64(4), report.Totals.Registrations)
	require.Equal(t, int64(2), report.Totals.RegisteredVisits)
	require.Equal(t, int64(1), report.Totals.PayingVisits)
	require.Equal(t, 62.5, report.Totals.CreditedBalanceUSD)
	require.Equal(t, int64(7), report.UnattributedRegistrations)
	require.Equal(t, "2026-11-30", report.EndDate)
	require.NoError(t, mock.ExpectationsWereMet())
}
func TestAcquisitionReportDatabaseFailureDoesNotReturnSuccessWithZeroes(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	defer db.Close()
	svc := &AcquisitionService{db: db}
	mock.ExpectBegin().WillReturnError(errors.New("offline"))
	report, err := svc.Report(context.Background(), time.Now(), time.Now(), "UTC")
	require.Error(t, err)
	require.Nil(t, report)
	require.NoError(t, mock.ExpectationsWereMet())
	_ = sql.LevelRepeatableRead
}
