//go:build integration

package trc20

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/lib/pq"
)

func nativeTestDatabase(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("TRC20_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set TRC20_TEST_DATABASE_URL to the isolated local trc20_tests database")
	}
	parsed, err := url.Parse(dsn)
	if err != nil {
		t.Fatal("invalid test database URL")
	}
	if (parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "localhost") || parsed.Path != "/trc20_tests" {
		t.Fatal("integration tests only allow the isolated local trc20_tests database")
	}
	admin, err := sql.Open("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err = admin.Ping(); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	random := make([]byte, 8)
	if _, err = rand.Read(random); err != nil {
		t.Fatal(err)
	}
	schema := "trc20_test_" + hex.EncodeToString(random)
	if _, err = admin.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	q := parsed.Query()
	q.Set("search_path", schema)
	parsed.RawQuery = q.Encode()
	db, err := sql.Open("postgres", parsed.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close(); _, _ = admin.Exec(`DROP SCHEMA ` + schema + ` CASCADE`); admin.Close() })
	_, err = db.Exec(`CREATE TABLE payment_orders(id BIGSERIAL PRIMARY KEY,out_trade_no VARCHAR(64) UNIQUE NOT NULL,provider_instance_id VARCHAR(64),provider_key VARCHAR(32),order_type VARCHAR(32),status VARCHAR(32),pay_amount NUMERIC(20,2),amount NUMERIC(20,2),created_at TIMESTAMPTZ,expires_at TIMESTAMPTZ)`)
	if err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "253_payment_trc20_intents.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(string(migration)); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(string(migration)); err != nil {
		t.Fatalf("migration must be repeatable: %v", err)
	}
	return db
}
func parentIntent(t *testing.T, db *sql.DB, key string, units int64) *Intent {
	t.Helper()
	now := time.Now().UTC().Truncate(time.Millisecond)
	i := &Intent{OutTradeNo: key, InstanceID: "1", Address: Contract, Network: Network, Contract: Contract, ExpectedUnits: units, BaseAmount: "1.00", CreditAmount: "1.20", CreatedAt: now.Add(-time.Minute), ExpiresAt: now.Add(30 * time.Minute), State: "pending"}
	err := db.QueryRow(`INSERT INTO payment_orders(out_trade_no,provider_instance_id,provider_key,order_type,status,pay_amount,amount,created_at,expires_at) VALUES($1,'1','usdt_trc20','balance','PENDING',1.00,1.20,$2,$3) RETURNING id`, key, i.CreatedAt, i.ExpiresAt).Scan(&i.OrderID)
	if err != nil {
		t.Fatal(err)
	}
	return i
}
func TestTRC20PostgresPermanentSlotsAndSnapshot(t *testing.T) {
	db := nativeTestDatabase(t)
	store := NewSQLStore(db)
	ctx := context.Background()
	a := parentIntent(t, db, "first", 1_003_217)
	ok, err := store.TryCreate(ctx, a)
	if err != nil || !ok {
		t.Fatalf("allocate: %v %v", ok, err)
	}
	saved, err := store.Get(ctx, a.OutTradeNo)
	if err != nil {
		t.Fatal(err)
	}
	if saved.BaseAmount != "1.00" || saved.CreditAmount != "1.20" || FormatUnits(saved.ExpectedUnits) != "1.003217" {
		t.Fatalf("invalid snapshots: %+v", saved)
	}
	for _, status := range []string{"CANCELLED", "EXPIRED", "COMPLETED"} {
		if _, err = db.Exec(`UPDATE payment_orders SET status=$2 WHERE id=$1`, a.OrderID, status); err != nil {
			t.Fatal(err)
		}
		candidate := parentIntent(t, db, "after-"+status, a.ExpectedUnits)
		if ok, err = store.TryCreate(ctx, candidate); err != nil || ok {
			t.Fatalf("reused %s slot: %v %v", status, ok, err)
		}
	}
	// An order cannot be assigned a second amount even under a fresh request.
	changed := *a
	changed.ExpectedUnits++
	if ok, err = store.TryCreate(ctx, &changed); err != nil || ok {
		t.Fatalf("reassigned original order: %v %v", ok, err)
	}
	// Identity and base-amount snapshots are validated at the SQL write boundary.
	foreign := parentIntent(t, db, "foreign-instance", 1_003_218)
	foreign.InstanceID = "2"
	if ok, err = store.TryCreate(ctx, foreign); err != nil || ok {
		t.Fatal("accepted foreign provider instance")
	}
	excessive := parentIntent(t, db, "wrong-base", 2_003_218)
	if ok, err = store.TryCreate(ctx, excessive); err != nil || ok {
		t.Fatal("accepted amount unrelated to parent base")
	}
}
func TestTRC20PostgresConcurrentAllocationAndEventClaim(t *testing.T) {
	db := nativeTestDatabase(t)
	store := NewSQLStore(db)
	ctx := context.Background()
	var intents []*Intent
	for n := 0; n < 24; n++ {
		intents = append(intents, parentIntent(t, db, fmt.Sprintf("race-%d", n), 1_000_001))
	}
	var winners atomic.Int32
	var winner atomic.Int32
	var wg sync.WaitGroup
	for n, i := range intents {
		wg.Add(1)
		go func(n int, i *Intent) {
			defer wg.Done()
			ok, err := store.TryCreate(ctx, i)
			if err != nil {
				t.Error(err)
			}
			if ok {
				winners.Add(1)
				winner.Store(int32(n))
			}
		}(n, i)
	}
	wg.Wait()
	if winners.Load() != 1 {
		t.Fatalf("allocation winners=%d", winners.Load())
	}
	chosen := intents[winner.Load()]
	event := Event{TransactionID: strings.Repeat("a", 64), Index: 0, Address: chosen.Address, Units: chosen.ExpectedUnits, Timestamp: time.Now().UTC()}
	winners.Store(0)
	for n := 0; n < 24; n++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, err := NewSQLStore(db).Confirm(ctx, chosen, event)
			if err != nil {
				t.Error(err)
			}
			if ok {
				winners.Add(1)
			}
		}()
	}
	wg.Wait()
	if winners.Load() != 1 {
		t.Fatalf("confirmation winners=%d", winners.Load())
	}
	next := parentIntent(t, db, "second-log", 1_000_002)
	if ok, err := store.TryCreate(ctx, next); err != nil || !ok {
		t.Fatal(err)
	}
	sameEvent := event
	sameEvent.Units = next.ExpectedUnits
	if ok, err := store.Confirm(ctx, next, sameEvent); err == nil || ok {
		t.Fatal("same transaction/log paid two orders")
	}
	sameEvent.Index = 1
	if ok, err := store.Confirm(ctx, next, sameEvent); err != nil || !ok {
		t.Fatalf("different log index must be independent: %v %v", ok, err)
	}
	// A new store after a crash sees confirmed deposits even in fulfillment states.
	for _, state := range []string{"PAID", "RECHARGING", "FAILED", "EXPIRED"} {
		if _, err := db.Exec(`UPDATE payment_orders SET status=$2,expires_at=$3 WHERE id=$1`, chosen.OrderID, state, time.Now().Add(-48*time.Hour)); err != nil {
			t.Fatal(err)
		}
		list, err := NewSQLStore(db).List(ctx, "1", time.Now().Add(72*time.Hour))
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, i := range list {
			if i.OrderID == chosen.OrderID && i.State == "confirmed" {
				found = true
			}
		}
		if !found {
			t.Fatalf("lost confirmed deposit after restart in %s", state)
		}
	}
}
func TestTRC20PostgresPaymentTimeAndLateConfirmation(t *testing.T) {
	db := nativeTestDatabase(t)
	store := NewSQLStore(db)
	ctx := context.Background()
	i := parentIntent(t, db, "late-confirmation", 1_000_020)
	if ok, err := store.TryCreate(ctx, i); err != nil || !ok {
		t.Fatal(err)
	}
	event := Event{TransactionID: strings.Repeat("b", 64), Index: 0, Address: i.Address, Units: i.ExpectedUnits, Timestamp: i.CreatedAt.Add(-time.Second)}
	if ok, err := store.Confirm(ctx, i, event); err == nil || ok {
		t.Fatal("accepted pre-order transfer")
	}
	event.Timestamp = i.ExpiresAt.Add(time.Millisecond)
	if ok, err := store.Confirm(ctx, i, event); err == nil || ok {
		t.Fatal("accepted payment after deadline")
	}
	// Parent expiry/cancellation never releases the slot or blocks an on-time tx.
	_, err := db.Exec(`UPDATE payment_orders SET status='EXPIRED' WHERE id=$1`, i.OrderID)
	if err != nil {
		t.Fatal(err)
	}
	event.Timestamp = i.ExpiresAt.Add(-time.Second)
	if ok, err := store.Confirm(ctx, i, event); err != nil || !ok {
		t.Fatalf("on-time payment discovered after expiry rejected: %v %v", ok, err)
	}
}

func TestTRC20PostgresRejectsPartialConfirmation(t *testing.T) {
	db := nativeTestDatabase(t)
	store := NewSQLStore(db)
	ctx := context.Background()
	i := parentIntent(t, db, "confirmation-check", 1_000_030)
	ok, err := store.TryCreate(ctx, i)
	if err != nil || !ok {
		t.Fatal(err)
	}
	tx := strings.Repeat("c", 64)
	when := i.CreatedAt.Add(time.Second)
	cases := []struct {
		name  string
		tx    any
		index any
		paid  any
	}{
		{"missing transaction", nil, 0, when},
		{"missing event index", tx, nil, when},
		{"missing payment time", tx, 0, nil},
		{"all confirmation fields null", nil, nil, nil},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			_, err := db.Exec(`UPDATE payment_trc20_intents SET state='confirmed',transaction_id=$2,event_index=$3,paid_at=$4 WHERE order_id=$1`, i.OrderID, tt.tx, tt.index, tt.paid)
			if err == nil {
				t.Fatal("partial confirmed state escaped database CHECK")
			}
			saved, err := store.Get(ctx, i.OutTradeNo)
			if err != nil {
				t.Fatal(err)
			}
			if saved.State != "pending" || saved.TransactionID != "" {
				t.Fatal("failed update changed pending intent")
			}
		})
	}
	if _, err := db.Exec(`UPDATE payment_trc20_intents SET transaction_id=$2 WHERE order_id=$1`, i.OrderID, tx); err == nil {
		t.Fatal("pending state must not contain partial confirmation")
	}
	if ok, err := store.Confirm(ctx, i, Event{TransactionID: tx, Index: 0, Address: i.Address, Units: i.ExpectedUnits, Timestamp: when}); err != nil || !ok {
		t.Fatalf("complete confirmation rejected: %v %v", ok, err)
	}
}
