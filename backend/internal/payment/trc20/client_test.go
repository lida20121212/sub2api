package trc20

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

type memoryStore struct {
	mu            sync.Mutex
	intents       map[string]*Intent
	events        map[string]string
	confirmations int
}

func newMemoryStore(intents ...*Intent) *memoryStore {
	s := &memoryStore{intents: map[string]*Intent{}, events: map[string]string{}}
	for _, i := range intents {
		copy := *i
		s.intents[i.OutTradeNo] = &copy
	}
	return s
}
func (s *memoryStore) Get(_ context.Context, key string) (*Intent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.intents[key]
	if i == nil {
		return nil, ErrNotFound
	}
	copy := *i
	return &copy, nil
}
func (s *memoryStore) TryCreate(_ context.Context, i *Intent) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, other := range s.intents {
		if other.OutTradeNo == i.OutTradeNo || (other.Address == i.Address && other.ExpectedUnits == i.ExpectedUnits) {
			return false, nil
		}
	}
	copy := *i
	s.intents[i.OutTradeNo] = &copy
	return true, nil
}
func (s *memoryStore) List(_ context.Context, _ string, _ time.Time) ([]*Intent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []*Intent
	for _, i := range s.intents {
		copy := *i
		out = append(out, &copy)
	}
	return out, nil
}
func (s *memoryStore) Confirm(_ context.Context, i *Intent, e Event) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	saved := s.intents[i.OutTradeNo]
	if saved == nil || saved.State != "pending" {
		return false, nil
	}
	key := fmt.Sprintf("%s:%d", e.TransactionID, e.Index)
	if other := s.events[key]; other != "" && other != i.OutTradeNo {
		return false, errors.New("duplicate event")
	}
	saved.State = "confirmed"
	saved.TransactionID = e.TransactionID
	saved.EventIndex = e.Index
	saved.PaidAt = e.Timestamp
	s.events[key] = i.OutTradeNo
	s.confirmations++
	return true, nil
}
func TestTRC20AddressAndExactUnits(t *testing.T) {
	if _, err := DecodeAddress(Contract); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", strings.Replace(Contract, "T", "0", 1), Contract[:33] + "1", "0x" + ContractHex} {
		if _, err := DecodeAddress(bad); err == nil {
			t.Fatalf("accepted address %q", bad)
		}
	}
	for text, want := range map[string]int64{"1": 1_000_000, "1.003217": 1_003_217, "0.000001": 1, "10.99": 10_990_000} {
		got, err := ParseUnits(text)
		if err != nil || got != want {
			t.Fatalf("%s: %d %v", text, got, err)
		}
		if FormatUnits(got) == "" {
			t.Fatal("missing formatting")
		}
	}
	for _, bad := range []string{"1e6", "NaN", "-1", "0", "1.0000001", "1.0 ", "9223372036854775808"} {
		if _, err := ParseUnits(bad); err == nil {
			t.Fatalf("accepted amount %q", bad)
		}
	}
}
func fixtureIntent(now time.Time) *Intent {
	return &Intent{OrderID: 1, OutTradeNo: "order-1", InstanceID: "1", Address: Contract, Network: Network, Contract: Contract, ExpectedUnits: 1_003_217, BaseAmount: "1.00", CreditAmount: "1.00", CreatedAt: now.Add(-20 * time.Minute), ExpiresAt: now.Add(-10 * time.Minute), State: "pending"}
}
func validReceipt(i *Intent, when time.Time) Receipt {
	var r Receipt
	r.ID = strings.Repeat("a", 64)
	r.BlockNumber = 10
	r.BlockTimestamp = when.UnixMilli()
	r.Receipt.Result = "SUCCESS"
	payload, _ := DecodeAddress(i.Address)
	r.Log = append(r.Log, struct {
		Address string   `json:"address"`
		Topics  []string `json:"topics"`
		Data    string   `json:"data"`
	}{Address: ContractHex, Topics: []string{TransferTopic, strings.Repeat("0", 64), strings.Repeat("0", 24) + hex.EncodeToString(payload)}, Data: fmt.Sprintf("%064x", i.ExpectedUnits)})
	return r
}
func transferFor(i *Intent, r Receipt) Transfer {
	var tr Transfer
	tr.TransactionID = r.ID
	tr.To = i.Address
	tr.Type = "Transfer"
	tr.Value = strconv.FormatInt(i.ExpectedUnits, 10)
	tr.BlockTimestamp = r.BlockTimestamp
	tr.TokenInfo.Address = Contract
	tr.TokenInfo.Decimals = 6
	return tr
}
func TestTRC20ScannerValidatesSolidifiedReceipt(t *testing.T) {
	tests := []struct {
		name   string
		change func(*Transfer, *Receipt)
		want   bool
	}{
		{"on-time transfer confirmed after expiry", func(*Transfer, *Receipt) {}, true},
		{"wrong indexed token", func(tr *Transfer, _ *Receipt) { tr.TokenInfo.Address = "other" }, false},
		{"approve is not transfer", func(tr *Transfer, _ *Receipt) { tr.Type = "Approval" }, false},
		{"wrong decimals", func(tr *Transfer, _ *Receipt) { tr.TokenInfo.Decimals = 18 }, false},
		{"wrong indexed recipient", func(tr *Transfer, _ *Receipt) { tr.To = "other" }, false},
		{"fractional unit string", func(tr *Transfer, _ *Receipt) { tr.Value = "1003217.0" }, false},
		{"failed receipt", func(_ *Transfer, r *Receipt) { r.Receipt.Result = "FAILED" }, false},
		{"failed transaction", func(_ *Transfer, r *Receipt) { r.Result = "FAILED" }, false},
		{"unconfirmed receipt", func(_ *Transfer, r *Receipt) { r.BlockNumber = 0 }, false},
		{"different transaction", func(_ *Transfer, r *Receipt) { r.ID = strings.Repeat("b", 64) }, false},
		{"wrong receipt contract", func(_ *Transfer, r *Receipt) { r.Log[0].Address = strings.Repeat("0", 40) }, false},
		{"wrong event topic", func(_ *Transfer, r *Receipt) { r.Log[0].Topics[0] = strings.Repeat("0", 64) }, false},
		{"wrong receipt recipient", func(_ *Transfer, r *Receipt) { r.Log[0].Topics[2] = strings.Repeat("0", 64) }, false},
		{"wrong exact amount", func(_ *Transfer, r *Receipt) { r.Log[0].Data = fmt.Sprintf("%064x", 1_003_218) }, false},
		{"paid after deadline", func(tr *Transfer, r *Receipt) {
			r.BlockTimestamp = time.Now().UnixMilli()
			tr.BlockTimestamp = r.BlockTimestamp
		}, false},
		{"old transfer", func(tr *Transfer, r *Receipt) {
			r.BlockTimestamp = time.Now().Add(-time.Hour).UnixMilli()
			tr.BlockTimestamp = r.BlockTimestamp
		}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			now := time.Now()
			i := fixtureIntent(now)
			receipt := validReceipt(i, i.CreatedAt.Add(time.Minute))
			transfer := transferFor(i, receipt)
			tt.change(&transfer, &receipt)
			store := newMemoryStore(i)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodGet {
					json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []Transfer{transfer}})
				} else {
					json.NewEncoder(w).Encode(receipt)
				}
			}))
			defer srv.Close()
			client := NewClient("test-only")
			client.baseURL = srv.URL
			client.HTTP = srv.Client()
			scanner := Scanner{Client: client, Store: store}
			_ = scanner.Scan(context.Background(), []*Intent{i}, now)
			saved, _ := store.Get(context.Background(), i.OutTradeNo)
			if (saved.State == "confirmed") != tt.want {
				t.Fatalf("state=%s", saved.State)
			}
			// A restarted scanner sees durable confirmation and cannot consume it twice.
			_ = scanner.Scan(context.Background(), []*Intent{saved}, now)
			if store.confirmations > 1 {
				t.Fatal("duplicate confirmation")
			}
		})
	}
}
func TestTRC20PaginationAndRetry(t *testing.T) {
	var attempts int
	var firstQuery string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		q := r.URL.Query()
		if q.Get("only_confirmed") != "true" || q.Get("contract_address") != Contract {
			t.Error("missing fixed query constraints")
		}
		if attempts == 1 {
			w.WriteHeader(429)
			return
		}
		if q.Get("fingerprint") == "" {
			q.Del("fingerprint")
			firstQuery = q.Encode()
			json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []any{}, "meta": map[string]any{"fingerprint": "next-page", "links": map[string]string{"next": "https://untrusted.invalid/never-follow"}}})
			return
		}
		q.Del("fingerprint")
		if q.Encode() != firstQuery {
			t.Error("pagination altered time window")
		}
		json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []any{}})
	}))
	defer srv.Close()
	client := NewClient("")
	client.baseURL = srv.URL
	client.HTTP = srv.Client()
	now := time.Now()
	if _, err := client.Transfers(context.Background(), Contract, now.Add(-time.Hour), now); err == nil {
		t.Fatal("429 should retry")
	}
	if _, err := client.Transfers(context.Background(), Contract, now.Add(-time.Hour), now); err != nil {
		t.Fatal(err)
	}
	if attempts != 3 {
		t.Fatalf("requests=%d", attempts)
	}
}
func TestTRC20AdaptiveWindowReachesTransfersBeyondPageLimit(t *testing.T) {
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		q := r.URL.Query()
		min, _ := strconv.ParseInt(q.Get("min_timestamp"), 10, 64)
		max, _ := strconv.ParseInt(q.Get("max_timestamp"), 10, 64)
		if max-min > 10 {
			json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []any{}, "meta": map[string]any{"fingerprint": "more", "links": map[string]string{"next": "pagination"}}})
			return
		}
		data := []Transfer{}
		if min <= 98 && max >= 98 {
			data = append(data, Transfer{TransactionID: "payment-beyond-original-page-limit"})
		}
		json.NewEncoder(w).Encode(map[string]any{"success": true, "data": data})
	}))
	defer srv.Close()
	client := NewClient("")
	client.baseURL = srv.URL
	client.HTTP = srv.Client()
	client.pageLimit = 1
	transfers, err := client.Transfers(context.Background(), Contract, time.UnixMilli(0), time.UnixMilli(100))
	if err != nil {
		t.Fatal(err)
	}
	if len(transfers) != 1 || hits < 3 {
		t.Fatalf("missing later transfer: %v, hits=%d", transfers, hits)
	}
}
func TestTRC20GroupsAddressAndCachesMultiEventReceipt(t *testing.T) {
	now := time.Now()
	a := fixtureIntent(now)
	b := *a
	b.OutTradeNo = "order-2"
	b.OrderID = 2
	b.ExpectedUnits++
	receipt := validReceipt(a, a.CreatedAt.Add(time.Minute))
	receipt.Log = append(receipt.Log, receipt.Log[0])
	receipt.Log[1].Data = fmt.Sprintf("%064x", b.ExpectedUnits)
	trA, trB := transferFor(a, receipt), transferFor(&b, receipt)
	var lists, receipts int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			lists++
			json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []Transfer{trA, trB}})
		} else {
			receipts++
			json.NewEncoder(w).Encode(receipt)
		}
	}))
	defer srv.Close()
	client := NewClient("")
	client.baseURL = srv.URL
	client.HTTP = srv.Client()
	store := newMemoryStore(a, &b)
	if err := (&Scanner{Client: client, Store: store}).Scan(context.Background(), []*Intent{a, &b}, now); err != nil {
		t.Fatal(err)
	}
	if lists != 1 || receipts != 1 || store.confirmations != 2 {
		t.Fatalf("lists=%d receipts=%d confirmations=%d", lists, receipts, store.confirmations)
	}
}
