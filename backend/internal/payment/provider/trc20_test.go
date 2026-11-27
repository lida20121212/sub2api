package provider

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/Wei-Shaw/sub2api/internal/payment"
	"github.com/Wei-Shaw/sub2api/internal/payment/trc20"
)

type trc20AllocationStore struct {
	mu         sync.Mutex
	intents    map[string]*trc20.Intent
	collisions int
	attempts   int
}

func (s *trc20AllocationStore) Get(_ context.Context, key string) (*trc20.Intent, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.intents[key]
	if i == nil {
		return nil, trc20.ErrNotFound
	}
	copy := *i
	return &copy, nil
}
func (s *trc20AllocationStore) TryCreate(_ context.Context, i *trc20.Intent) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.attempts++
	if s.collisions > 0 {
		s.collisions--
		return false, nil
	}
	if s.intents == nil {
		s.intents = map[string]*trc20.Intent{}
	}
	for _, existing := range s.intents {
		if existing.OutTradeNo == i.OutTradeNo || (existing.Address == i.Address && existing.ExpectedUnits == i.ExpectedUnits) {
			return false, nil
		}
	}
	copy := *i
	s.intents[i.OutTradeNo] = &copy
	return true, nil
}
func (s *trc20AllocationStore) List(context.Context, string, time.Time) ([]*trc20.Intent, error) {
	return nil, nil
}
func (s *trc20AllocationStore) Confirm(context.Context, *trc20.Intent, trc20.Event) (bool, error) {
	return false, errors.New("unexpected confirmation")
}
func TestTRC20PaymentAllocationAndAddressQRCode(t *testing.T) {
	store := &trc20AllocationStore{collisions: 3}
	p, err := NewTRC20("1", map[string]string{"addresses": trc20.Contract, "trongridApiKey": "test-key"}, store)
	if err != nil {
		t.Fatal(err)
	}
	randomCall := 0
	p.random = func(n int64) (int64, error) {
		randomCall++
		if n == 9999 {
			return 3216, nil
		}
		return 0, nil
	}
	req := payment.CreatePaymentRequest{OrderID: "order-1", Amount: "1.00", CreditAmount: "1.20", OrderType: payment.OrderTypeBalance, CreatedAt: time.Now().Add(-time.Minute), ExpiresAt: time.Now().Add(time.Hour)}
	result, err := p.CreatePayment(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	if result.QRCode != trc20.Contract || result.CryptoPayment.Address != trc20.Contract {
		t.Fatal("QR code must be the assigned TRON address")
	}
	if result.CryptoPayment.ExactAmount != "1.003217" || result.CryptoPayment.CreditAmount != "1.20" || result.Currency != "USD" {
		t.Fatalf("incorrect amount contract: %+v", result.CryptoPayment)
	}
	if store.attempts != 4 || randomCall != 8 {
		t.Fatalf("collisions were not retried: attempts=%d calls=%d", store.attempts, randomCall)
	}
	// Reopening the checkout preserves address/amount despite new random results.
	p.random = func(int64) (int64, error) { t.Fatal("resume must not allocate a new slot"); return 0, nil }
	resumed, err := p.CreatePayment(context.Background(), req)
	if err != nil || resumed.CryptoPayment.ExactAmount != result.CryptoPayment.ExactAmount {
		t.Fatal("intent changed on resume")
	}
	if _, err := p.VerifyNotification(context.Background(), "{}", nil); err == nil {
		t.Fatal("public callback accepted")
	}
	if _, err := p.Refund(context.Background(), payment.RefundRequest{}); err == nil {
		t.Fatal("automatic refund accepted")
	}
	req.OrderType = payment.OrderTypeSubscription
	if _, err := p.CreatePayment(context.Background(), req); err == nil {
		t.Fatal("subscription accepted")
	}
}
func TestTRC20AllocationConflictIsBounded(t *testing.T) {
	store := &trc20AllocationStore{collisions: 1000}
	p, err := NewTRC20("1", map[string]string{"addresses": trc20.Contract, "trongridApiKey": "test-key"}, store)
	if err != nil {
		t.Fatal(err)
	}
	req := payment.CreatePaymentRequest{OrderID: "exhausted", Amount: "1.00", CreditAmount: "1.00", OrderType: payment.OrderTypeBalance, CreatedAt: time.Now(), ExpiresAt: time.Now().Add(time.Hour)}
	if _, err := p.CreatePayment(context.Background(), req); err == nil {
		t.Fatal("exhausted pool should fail explicitly")
	}
	if store.attempts != 256 {
		t.Fatalf("unbounded allocation: %d", store.attempts)
	}
}
func TestTRC20ConcurrentResumeKeepsOneIntent(t *testing.T) {
	store := &trc20AllocationStore{}
	p, err := NewTRC20("1", map[string]string{"addresses": trc20.Contract, "trongridApiKey": "test-key"}, store)
	if err != nil {
		t.Fatal(err)
	}
	req := payment.CreatePaymentRequest{OrderID: "concurrent-order", Amount: "1.00", CreditAmount: "1.00", OrderType: payment.OrderTypeBalance, CreatedAt: time.Now(), ExpiresAt: time.Now().Add(time.Hour)}
	var wg sync.WaitGroup
	results := make(chan string, 20)
	for n := 0; n < 20; n++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			result, err := p.CreatePayment(context.Background(), req)
			if err != nil {
				t.Error(err)
				return
			}
			results <- result.CryptoPayment.ExactAmount
		}()
	}
	wg.Wait()
	close(results)
	amount := ""
	for actual := range results {
		if amount == "" {
			amount = actual
		}
		if amount != actual {
			t.Fatal("concurrent checkout allocated two intents")
		}
	}
}
