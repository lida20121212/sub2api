package trc20

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// SQLDB is satisfied by ent.Client's sql/execquery support and database/sql.DB.
// A dedicated SQL ledger keeps integer matching and cross-instance UNIQUE
// constraints independent of the existing two-decimal PaymentOrder entity.
type SQLDB interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}
type SQLStore struct{ DB SQLDB }

func NewSQLStore(db SQLDB) *SQLStore { return &SQLStore{DB: db} }

const columns = `i.order_id,i.out_trade_no,i.provider_instance_id,i.address,i.network,i.contract,i.expected_units,CAST(i.base_amount AS TEXT),CAST(i.credit_amount AS TEXT),i.created_at,i.expires_at,i.state,COALESCE(i.transaction_id,''),COALESCE(i.event_index,-1),i.paid_at`

func scanIntent(rows *sql.Rows) (*Intent, error) {
	var i Intent
	var paid sql.NullTime
	if err := rows.Scan(&i.OrderID, &i.OutTradeNo, &i.InstanceID, &i.Address, &i.Network, &i.Contract, &i.ExpectedUnits, &i.BaseAmount, &i.CreditAmount, &i.CreatedAt, &i.ExpiresAt, &i.State, &i.TransactionID, &i.EventIndex, &paid); err != nil {
		return nil, err
	}
	if paid.Valid {
		i.PaidAt = paid.Time
	}
	return &i, nil
}
func (s *SQLStore) Get(ctx context.Context, order string) (*Intent, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+columns+` FROM payment_trc20_intents i WHERE i.out_trade_no=$1`, order)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return nil, err
		}
		return nil, ErrNotFound
	}
	return scanIntent(rows)
}
func (s *SQLStore) TryCreate(ctx context.Context, i *Intent) (bool, error) {
	// Both order uniqueness and address/amount permanence are decided by Postgres.
	result, err := s.DB.ExecContext(ctx, `INSERT INTO payment_trc20_intents(order_id,out_trade_no,provider_instance_id,address,network,contract,expected_units,base_amount,credit_amount,created_at,expires_at,state)
 SELECT id,out_trade_no,CAST($2 AS VARCHAR(64)),CAST($3 AS VARCHAR(34)),CAST($4 AS VARCHAR(16)),CAST($5 AS VARCHAR(34)),CAST($6 AS BIGINT),pay_amount,amount,created_at,expires_at,'pending' FROM payment_orders WHERE out_trade_no=$1 AND provider_key='usdt_trc20' AND order_type='balance' AND status='PENDING' AND provider_instance_id=CAST($2 AS VARCHAR(64)) AND pay_amount*1000000 < CAST($6 AS BIGINT) AND pay_amount*1000000 >= CAST($6 AS BIGINT)-9999
 ON CONFLICT DO NOTHING`, i.OutTradeNo, i.InstanceID, i.Address, Network, Contract, i.ExpectedUnits)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count == 1, err
}
func (s *SQLStore) List(ctx context.Context, instance string, now time.Time) ([]*Intent, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+columns+` FROM payment_trc20_intents i JOIN payment_orders o ON o.id=i.order_id
 WHERE i.provider_instance_id=$1 AND o.status NOT IN ('COMPLETED','REFUNDED','PARTIALLY_REFUNDED') AND (i.state='confirmed' OR i.expires_at >= $2) ORDER BY i.created_at,i.order_id`, instance, now.Add(-ObservationWindow))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Intent
	for rows.Next() {
		i, err := scanIntent(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}
func (s *SQLStore) Confirm(ctx context.Context, i *Intent, e Event) (bool, error) {
	if i == nil || e.TransactionID == "" || e.Index < 0 || e.Address != i.Address || e.Units != i.ExpectedUnits || e.Timestamp.Before(i.CreatedAt) || e.Timestamp.After(i.ExpiresAt) {
		return false, errors.New("TRC20 event does not match intent")
	}
	// The unique event constraint prevents a single transfer from paying two orders.
	result, err := s.DB.ExecContext(ctx, `UPDATE payment_trc20_intents SET state='confirmed',transaction_id=$2,event_index=$3,paid_at=$4
 WHERE order_id=$1 AND state='pending' AND address=$5 AND expected_units=$6 AND network=$7 AND contract=$8 AND created_at<=$4 AND expires_at>=$4`, i.OrderID, e.TransactionID, e.Index, e.Timestamp, e.Address, e.Units, Network, Contract)
	if err != nil {
		return false, fmt.Errorf("persist TRC20 confirmation: %w", err)
	}
	count, err := result.RowsAffected()
	return count == 1, err
}
