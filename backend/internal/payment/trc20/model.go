// Package trc20 implements read-only TRON mainnet USDT deposit accounting.
package trc20

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	Network           = "TRC20"
	Asset             = "USDT"
	Contract          = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
	ContractHex       = "a614f803b6fd780986a42c78ec9c7f77e6ded13c"
	TransferTopic     = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
	ObservationWindow = 24 * time.Hour
)

var ErrNotFound = errors.New("TRC20 intent not found")
var amountPattern = regexp.MustCompile(`^[0-9]+(?:\.[0-9]{1,6})?$`)

// ParseUnits never passes payment matching through floating point.
func ParseUnits(amount string) (int64, error) {
	if !amountPattern.MatchString(amount) {
		return 0, errors.New("invalid USDT decimal amount")
	}
	parts := strings.SplitN(amount, ".", 2)
	fraction := ""
	if len(parts) == 2 {
		fraction = parts[1]
	}
	units, err := strconv.ParseInt(strings.TrimLeft(parts[0]+fraction+strings.Repeat("0", 6-len(fraction)), "0"), 10, 64)
	if err != nil || units <= 0 {
		return 0, errors.New("USDT amount is out of range")
	}
	return units, nil
}
func FormatUnits(units int64) string { return fmt.Sprintf("%d.%06d", units/1_000_000, units%1_000_000) }

// DecodeAddress verifies the mainnet prefix and Base58Check checksum.
func DecodeAddress(address string) ([]byte, error) {
	if len(address) != 34 || address[0] != 'T' {
		return nil, errors.New("invalid TRON mainnet address")
	}
	const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
	value := new(big.Int)
	for _, c := range address {
		index := strings.IndexRune(alphabet, c)
		if index < 0 {
			return nil, errors.New("invalid TRON address alphabet")
		}
		value.Mul(value, big.NewInt(58))
		value.Add(value, big.NewInt(int64(index)))
	}
	raw := value.Bytes()
	if len(raw) != 25 || raw[0] != 0x41 {
		return nil, errors.New("invalid TRON address payload")
	}
	first := sha256.Sum256(raw[:21])
	second := sha256.Sum256(first[:])
	if !strings.EqualFold(hex.EncodeToString(raw[21:]), hex.EncodeToString(second[:4])) {
		return nil, errors.New("invalid TRON address checksum")
	}
	return raw[1:21], nil
}
func ParseAddresses(raw string) ([]string, error) {
	addresses := strings.FieldsFunc(raw, func(r rune) bool { return r == '\n' || r == '\r' || r == ',' })
	out := make([]string, 0, len(addresses))
	seen := map[string]bool{}
	for _, address := range addresses {
		address = strings.TrimSpace(address)
		if address == "" {
			continue
		}
		if _, err := DecodeAddress(address); err != nil {
			return nil, err
		}
		if !seen[address] {
			out = append(out, address)
			seen[address] = true
		}
	}
	if len(out) == 0 || len(out) > 100 {
		return nil, errors.New("configure between 1 and 100 valid TRON addresses")
	}
	return out, nil
}

type Intent struct {
	OrderID       int64
	OutTradeNo    string
	InstanceID    string
	Address       string
	Network       string
	Contract      string
	ExpectedUnits int64
	BaseAmount    string
	CreditAmount  string
	CreatedAt     time.Time
	ExpiresAt     time.Time
	State         string
	TransactionID string
	EventIndex    int
	PaidAt        time.Time
}
type Event struct {
	TransactionID string
	Index         int
	Address       string
	Units         int64
	Timestamp     time.Time
}
type Store interface {
	Get(context.Context, string) (*Intent, error)
	TryCreate(context.Context, *Intent) (bool, error)
	List(context.Context, string, time.Time) ([]*Intent, error)
	Confirm(context.Context, *Intent, Event) (bool, error)
}
