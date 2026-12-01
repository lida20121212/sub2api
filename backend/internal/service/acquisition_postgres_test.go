//go:build integration

package service

import (
	"context"
	"database/sql"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Wei-Shaw/sub2api/migrations"
	_ "github.com/lib/pq"
	"github.com/stretchr/testify/require"
)

// ACQUISITION_TEST_DSN must point at a PostgreSQL test instance. Every table is
// temporary on one connection; no production account or order is needed.
func TestAcquisitionPostgresCohortAndPaymentExclusions(t *testing.T) {
	dsn := os.Getenv("ACQUISITION_TEST_DSN")
	if dsn == "" {
		t.Skip("ACQUISITION_TEST_DSN not set")
	}
	db, err := sql.Open("postgres", dsn)
	require.NoError(t, err)
	defer db.Close()
	db.SetMaxOpenConns(1)
	fixture, err := os.ReadFile("testdata/acquisition_fixture.sql")
	require.NoError(t, err)
	parts := strings.SplitN(string(fixture), "INSERT INTO acquisition_visits", 2)
	require.Len(t, parts, 2)
	migration, err := migrations.FS.ReadFile("254_acquisition_attribution.sql")
	require.NoError(t, err)
	temporary := strings.ReplaceAll(string(migration), "CREATE TABLE IF NOT EXISTS", "CREATE TEMP TABLE IF NOT EXISTS")
	_, err = db.Exec(parts[0] + temporary + "INSERT INTO acquisition_visits" + parts[1])
	require.NoError(t, err)
	service := &AcquisitionService{db: db}
	now := time.Now().UTC()
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC).AddDate(0, 0, -1)
	report, err := service.Report(context.Background(), start, start.AddDate(0, 0, 3), "UTC")
	require.NoError(t, err)
	require.Equal(t, AcquisitionMetrics{Visits: 3, RegisterClickVisits: 1, Registrations: 4, RegisteredVisits: 3, PayingUsers: 2, PayingVisits: 1, CompletedOrders: 3, CreditedBalanceUSD: 35}, report.Totals)
	require.Equal(t, int64(1), report.UnattributedRegistrations)
	token := strings.Repeat("12", 32)
	require.NoError(t, service.RecordVisit(context.Background(), token, "google_organic", "/"))
	require.NoError(t, service.RecordVisit(context.Background(), token, "direct", "/guides/base-url/"))
	var count int
	var source string
	require.NoError(t, db.QueryRow("SELECT count(*),min(source) FROM acquisition_visits WHERE token_hash=$1", AcquisitionTokenHash(token)).Scan(&count, &source))
	require.Equal(t, 1, count)
	require.Equal(t, "google_organic", source)
}
