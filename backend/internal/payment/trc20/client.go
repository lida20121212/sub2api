package trc20

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const tronGridURL = "https://api.trongrid.io"

var txPattern = regexp.MustCompile(`^[0-9a-fA-F]{64}$`)

type Client struct {
	HTTP      *http.Client
	APIKey    string
	baseURL   string
	pageLimit int
}

func NewClient(key string) *Client {
	return &Client{APIKey: key, baseURL: tronGridURL, HTTP: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (c *Client) request(ctx context.Context, method, path string, payload any, target any) error {
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return err
	}
	if c.APIKey != "" {
		req.Header.Set("TRON-PRO-API-KEY", c.APIKey)
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return errors.New("TronGrid request failed")
	}
	defer resp.Body.Close()
	// Never include provider bodies, request headers, or API keys in errors/logs.
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("TronGrid HTTP %d; retry on next scan", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return errors.New("read TronGrid response")
	}
	if err := json.Unmarshal(data, target); err != nil {
		return errors.New("invalid TronGrid response")
	}
	return nil
}

type Transfer struct {
	TransactionID  string `json:"transaction_id"`
	To             string `json:"to"`
	Type           string `json:"type"`
	Value          string `json:"value"`
	BlockTimestamp int64  `json:"block_timestamp"`
	TokenInfo      struct {
		Address  string `json:"address"`
		Decimals int    `json:"decimals"`
	} `json:"token_info"`
}
type transferPage struct {
	Data    []Transfer `json:"data"`
	Success bool       `json:"success"`
	Meta    struct {
		Fingerprint string `json:"fingerprint"`
		Links       struct {
			Next string `json:"next"`
		} `json:"links"`
	} `json:"meta"`
}
type Receipt struct {
	ID             string `json:"id"`
	Result         string `json:"result"`
	BlockNumber    int64  `json:"blockNumber"`
	BlockTimestamp int64  `json:"blockTimeStamp"`
	Receipt        struct {
		Result string `json:"result"`
	} `json:"receipt"`
	Log []struct {
		Address string   `json:"address"`
		Topics  []string `json:"topics"`
		Data    string   `json:"data"`
	} `json:"log"`
}

// Transfers rescans the complete bounded window. A failed/incomplete page never
// advances a cursor, so index lag, 429s and restarts cannot skip deposits.
var errPageLimit = errors.New("TronGrid page limit reached")

func (c *Client) Transfers(ctx context.Context, address string, min, max time.Time) ([]Transfer, error) {
	budget := 0
	return c.transfersSplit(ctx, address, min.UnixMilli(), max.UnixMilli(), &budget)
}
func (c *Client) transfersSplit(ctx context.Context, address string, min, max int64, budget *int) ([]Transfer, error) {
	transfers, err := c.transfersWindow(ctx, address, min, max, budget)
	if !errors.Is(err, errPageLimit) {
		return transfers, err
	}
	if min >= max {
		return nil, errors.New("TronGrid single-millisecond window exceeds page limit; requires manual review")
	}
	midpoint := min + (max-min)/2
	left, err := c.transfersSplit(ctx, address, min, midpoint, budget)
	if err != nil {
		return nil, err
	}
	right, err := c.transfersSplit(ctx, address, midpoint+1, max, budget)
	if err != nil {
		return nil, err
	}
	return append(left, right...), nil
}
func (c *Client) transfersWindow(ctx context.Context, address string, min, max int64, budget *int) ([]Transfer, error) {
	values := url.Values{"only_confirmed": {"true"}, "only_to": {"true"}, "contract_address": {Contract}, "limit": {"200"}, "min_timestamp": {strconv.FormatInt(min, 10)}, "max_timestamp": {strconv.FormatInt(max, 10)}, "order_by": {"block_timestamp,asc"}}
	var out []Transfer
	seen := map[string]bool{}
	limit := c.pageLimit
	if limit <= 0 {
		limit = 50
	}
	for page := 0; page < limit; page++ {
		if *budget >= 512 {
			return nil, errors.New("TronGrid scan request budget reached; intent retained for retry")
		}
		(*budget)++
		var result transferPage
		if err := c.request(ctx, http.MethodGet, "/v1/accounts/"+address+"/transactions/trc20?"+values.Encode(), nil, &result); err != nil {
			return nil, err
		}
		if !result.Success {
			return nil, errors.New("TronGrid transfer query unsuccessful")
		}
		out = append(out, result.Data...)
		if result.Meta.Links.Next == "" {
			return out, nil
		}
		fingerprint := result.Meta.Fingerprint
		if fingerprint == "" || seen[fingerprint] {
			return nil, errors.New("incomplete TronGrid pagination")
		}
		seen[fingerprint] = true
		values.Set("fingerprint", fingerprint)
	}
	return nil, errPageLimit
}
func (c *Client) GetReceipt(ctx context.Context, id string) (*Receipt, error) {
	if !txPattern.MatchString(id) {
		return nil, errors.New("invalid transaction ID")
	}
	var result Receipt
	if err := c.request(ctx, http.MethodPost, "/walletsolidity/gettransactioninfobyid", map[string]string{"value": id}, &result); err != nil {
		return nil, err
	}
	if !strings.EqualFold(result.ID, id) || result.BlockNumber <= 0 || result.BlockTimestamp <= 0 || result.Result == "FAILED" || result.Receipt.Result != "SUCCESS" {
		return nil, errors.New("transaction is not a successful solidified transfer")
	}
	if result.Result != "" && result.Result != "SUCCESS" {
		return nil, errors.New("transaction result is not successful")
	}
	return &result, nil
}
func receiptEvents(receipt *Receipt, address string) []Event {
	payload, err := DecodeAddress(address)
	if err != nil {
		return nil
	}
	receiver := hex.EncodeToString(payload)
	var out []Event
	for index, log := range receipt.Log {
		if !strings.EqualFold(log.Address, ContractHex) || len(log.Topics) != 3 || !strings.EqualFold(log.Topics[0], TransferTopic) || len(log.Topics[2]) != 64 || !strings.EqualFold(log.Topics[2][:24], strings.Repeat("0", 24)) || !strings.EqualFold(log.Topics[2][24:], receiver) || len(log.Data) != 64 {
			continue
		}
		if _, err := hex.DecodeString(log.Topics[1]); err != nil || len(log.Topics[1]) != 64 {
			continue
		}
		amount, ok := new(big.Int).SetString(log.Data, 16)
		if !ok || !amount.IsInt64() || amount.Sign() <= 0 {
			continue
		}
		out = append(out, Event{TransactionID: strings.ToLower(receipt.ID), Index: index, Address: address, Units: amount.Int64(), Timestamp: time.UnixMilli(receipt.BlockTimestamp)})
	}
	return out
}

type Scanner struct {
	Client *Client
	Store  Store
}

func (s *Scanner) Scan(ctx context.Context, intents []*Intent, now time.Time) error {
	byAddress := map[string][]*Intent{}
	for _, i := range intents {
		if i.State == "pending" {
			byAddress[i.Address] = append(byAddress[i.Address], i)
		}
	}
	receipts := map[string]*Receipt{}
	receiptErrors := map[string]bool{}
	var scanErrors []error
	for address, group := range byAddress {
		min, max := group[0].CreatedAt, group[0].ExpiresAt
		for _, i := range group {
			if i.CreatedAt.Before(min) {
				min = i.CreatedAt
			}
			if i.ExpiresAt.After(max) {
				max = i.ExpiresAt
			}
		}
		if max.After(now) {
			max = now
		}
		if max.Before(min) {
			continue
		}
		transfers, err := s.Client.Transfers(ctx, address, min, max)
		if err != nil {
			scanErrors = append(scanErrors, err)
			continue
		}
		for _, t := range transfers {
			if t.Type != "Transfer" || t.To != address || t.TokenInfo.Address != Contract || t.TokenInfo.Decimals != 6 || !txPattern.MatchString(t.TransactionID) {
				continue
			}
			if t.Value == "" || strings.IndexFunc(t.Value, func(r rune) bool { return r < '0' || r > '9' }) >= 0 {
				continue
			}
			units, err := strconv.ParseInt(t.Value, 10, 64)
			if err != nil || units <= 0 {
				continue
			}
			possible := false
			for _, i := range group {
				when := time.UnixMilli(t.BlockTimestamp)
				if units == i.ExpectedUnits && !when.Before(i.CreatedAt) && !when.After(i.ExpiresAt) {
					possible = true
					break
				}
			}
			if !possible {
				continue
			}
			id := strings.ToLower(t.TransactionID)
			receipt := receipts[id]
			if receipt == nil && !receiptErrors[id] {
				receipt, err = s.Client.GetReceipt(ctx, id)
				if err != nil {
					receiptErrors[id] = true
					scanErrors = append(scanErrors, err)
					continue
				}
				receipts[id] = receipt
			}
			if receipt == nil {
				continue
			}
			for _, event := range receiptEvents(receipt, address) {
				for _, i := range group {
					if i.State == "pending" && event.Units == i.ExpectedUnits && !event.Timestamp.Before(i.CreatedAt) && !event.Timestamp.After(i.ExpiresAt) {
						confirmed, err := s.Store.Confirm(ctx, i, event)
						if err != nil {
							scanErrors = append(scanErrors, err)
							continue
						}
						if confirmed {
							i.State = "confirmed"
							i.TransactionID = event.TransactionID
							i.EventIndex = event.Index
							i.PaidAt = event.Timestamp
						}
					}
				}
			}
		}
	}
	return errors.Join(scanErrors...)
}
