package service

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"net/url"
	"os"
	"regexp"
	"time"
)

var ErrAcquisitionInput = errors.New("invalid acquisition input")
var acquisitionTokenPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

type acquisitionContextKey struct{}

// WithAcquisitionToken only annotates new account creation, never login or balances.
func WithAcquisitionToken(ctx context.Context, token string) context.Context {
	return context.WithValue(ctx, acquisitionContextKey{}, AcquisitionTokenHash(token))
}
func AcquisitionTokenHash(token string) string {
	if !acquisitionTokenPattern.MatchString(token) {
		return ""
	}
	digest := sha256.Sum256([]byte(token))
	return hex.EncodeToString(digest[:])
}
func AcquisitionTokenHashFromContext(ctx context.Context) string {
	value, _ := ctx.Value(acquisitionContextKey{}).(string)
	return value
}

type AcquisitionService struct {
	db         *sql.DB
	siteOrigin string
}

func NewAcquisitionService(db *sql.DB) *AcquisitionService {
	return &AcquisitionService{db: db, siteOrigin: acquisitionOrigin(os.Getenv("ACQUISITION_SITE_ORIGIN"))}
}
func acquisitionOrigin(value string) string {
	parsed, err := url.Parse(value)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil || (parsed.Path != "" && parsed.Path != "/") || parsed.RawQuery != "" || parsed.Fragment != "" {
		return ""
	}
	return parsed.Scheme + "://" + parsed.Host
}
func (s *AcquisitionService) AllowsOrigin(origin string) bool {
	return s != nil && s.siteOrigin != "" && origin == s.siteOrigin
}
func ValidAcquisitionVisit(source, path string) bool {
	switch source {
	case "google_organic", "other_search", "referral", "direct":
	default:
		return false
	}
	switch path {
	case "/", "/guides/claude-code/", "/guides/base-url/", "/guides/usdt-trc20-recharge/", "/pricing/":
		return true
	}
	return false
}
func ValidAcquisitionPosition(position string) bool {
	switch position {
	case "header", "hero", "guide_next", "steps", "footer", "closing", "other":
		return true
	}
	return false
}
func (s *AcquisitionService) RecordVisit(ctx context.Context, token, source, path string) error {
	hash := AcquisitionTokenHash(token)
	if hash == "" || !ValidAcquisitionVisit(source, path) {
		return ErrAcquisitionInput
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO acquisition_visits (token_hash, source, landing_page) VALUES ($1,$2,$3) ON CONFLICT (token_hash) DO NOTHING`, hash, source, path)
	return err
}
func (s *AcquisitionService) RecordClick(ctx context.Context, token, position string) error {
	hash := AcquisitionTokenHash(token)
	if hash == "" || !ValidAcquisitionPosition(position) {
		return ErrAcquisitionInput
	}
	_, err := s.db.ExecContext(ctx, `UPDATE acquisition_visits SET register_clicked_at=NOW(), click_position=$2 WHERE token_hash=$1 AND expires_at>NOW() AND register_clicked_at IS NULL`, hash, position)
	return err
}

type AcquisitionMetrics struct {
	Visits              int64   `json:"visits"`
	RegisterClickVisits int64   `json:"register_click_visits"`
	Registrations       int64   `json:"registrations"`
	RegisteredVisits    int64   `json:"registered_visits"`
	PayingUsers         int64   `json:"paying_users"`
	PayingVisits        int64   `json:"paying_visits"`
	CompletedOrders     int64   `json:"completed_orders"`
	CreditedBalanceUSD  float64 `json:"credited_balance_usd"`
}
type AcquisitionRow struct {
	Source      string `json:"source"`
	LandingPage string `json:"landing_page"`
	AcquisitionMetrics
}
type AcquisitionReport struct {
	StartDate                 string             `json:"start_date"`
	EndDate                   string             `json:"end_date"`
	Timezone                  string             `json:"timezone"`
	AttributionDays           int                `json:"attribution_days"`
	Cohort                    string             `json:"cohort"`
	Totals                    AcquisitionMetrics `json:"totals"`
	Rows                      []AcquisitionRow   `json:"rows"`
	UnattributedRegistrations int64              `json:"unattributed_registrations"`
}

// Cohort dates apply to first visits. Downstream outcomes accumulate as of now.
// Pre-aggregate per visit before joining, so multiple accounts/orders cannot
// multiply visits or inflate the distinct-visit conversion rates.
const acquisitionReportSQL = `
WITH cohort AS (
 SELECT id,source,landing_page,register_clicked_at FROM acquisition_visits
 WHERE first_seen_at >= $1 AND first_seen_at < $2
), registered AS (
 SELECT a.user_id,a.visit_id,a.registered_at FROM user_acquisition a
 JOIN cohort c ON c.id=a.visit_id
 JOIN users u ON u.id=a.user_id AND u.deleted_at IS NULL AND u.role='user'
 WHERE a.registered_at <= NOW()
), signups AS (
 SELECT visit_id,COUNT(*) AS accounts FROM registered GROUP BY visit_id
), paid AS (
 SELECT a.visit_id,COUNT(DISTINCT p.user_id) AS users,COUNT(*) AS orders,SUM(p.amount) AS credited
 FROM registered a JOIN payment_orders p ON p.user_id=a.user_id
 WHERE p.order_type='balance' AND p.status='COMPLETED'
 AND p.paid_at IS NOT NULL AND p.completed_at IS NOT NULL AND p.pay_amount>0
 AND p.completed_at>=a.registered_at AND p.completed_at<=NOW()
 GROUP BY a.visit_id
)
SELECT c.source,c.landing_page,COUNT(*),COUNT(c.register_clicked_at),
 COALESCE(SUM(s.accounts),0),COUNT(s.visit_id),COALESCE(SUM(p.users),0),COUNT(p.visit_id),
 COALESCE(SUM(p.orders),0),COALESCE(SUM(p.credited),0)
FROM cohort c LEFT JOIN signups s ON s.visit_id=c.id LEFT JOIN paid p ON p.visit_id=c.id
GROUP BY c.source,c.landing_page ORDER BY c.source,c.landing_page`

func (s *AcquisitionService) Report(ctx context.Context, start, end time.Time, zone string) (*AcquisitionReport, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	report := &AcquisitionReport{StartDate: start.Format("2006-01-02"), EndDate: end.AddDate(0, 0, -1).Format("2006-01-02"), Timezone: zone, AttributionDays: 30, Cohort: "first_visit", Rows: []AcquisitionRow{}}
	rows, err := tx.QueryContext(ctx, acquisitionReportSQL, start, end)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var row AcquisitionRow
		if err := rows.Scan(&row.Source, &row.LandingPage, &row.Visits, &row.RegisterClickVisits, &row.Registrations, &row.RegisteredVisits, &row.PayingUsers, &row.PayingVisits, &row.CompletedOrders, &row.CreditedBalanceUSD); err != nil {
			_ = rows.Close()
			return nil, err
		}
		report.Rows = append(report.Rows, row)
		total := &report.Totals
		total.Visits += row.Visits
		total.RegisterClickVisits += row.RegisterClickVisits
		total.Registrations += row.Registrations
		total.RegisteredVisits += row.RegisteredVisits
		total.PayingUsers += row.PayingUsers
		total.PayingVisits += row.PayingVisits
		total.CompletedOrders += row.CompletedOrders
		total.CreditedBalanceUSD += row.CreditedBalanceUSD
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM users u LEFT JOIN user_acquisition a ON a.user_id=u.id WHERE u.created_at >= $1 AND u.created_at < $2 AND u.role='user' AND u.deleted_at IS NULL AND a.user_id IS NULL`, start, end).Scan(&report.UnattributedRegistrations)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return report, nil
}

// Unconverted anonymous records age out after 180 days. Converted records remain
// linked to the account for cohort reporting; account hard-deletion cascades.
// Bounded batches keep ingestion work predictable. Triggered by hourly ingestion maintenance.
func (s *AcquisitionService) Prune(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM acquisition_visits WHERE id IN (SELECT v.id FROM acquisition_visits v WHERE v.expires_at<NOW()-INTERVAL '150 days' AND NOT EXISTS (SELECT 1 FROM user_acquisition a WHERE a.visit_id=v.id) ORDER BY v.expires_at LIMIT 1000)`)
	return err
}
