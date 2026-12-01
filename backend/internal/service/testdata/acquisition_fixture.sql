-- All objects are connection-local temporary tables. Never read real users or payments.
CREATE TEMP TABLE users (id BIGINT PRIMARY KEY, role TEXT DEFAULT 'user', deleted_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TEMP TABLE payment_orders (id BIGINT PRIMARY KEY,user_id BIGINT,amount NUMERIC,pay_amount NUMERIC,order_type TEXT,status TEXT,paid_at TIMESTAMPTZ,completed_at TIMESTAMPTZ);
INSERT INTO acquisition_visits(id,token_hash,source,landing_page,first_seen_at,expires_at,register_clicked_at) VALUES
 (1,repeat('a',64),'google_organic','/guides/claude-code/',NOW()-INTERVAL '2 hours',NOW()+INTERVAL '30 days',NOW()-INTERVAL '1 hour'),
 (2,repeat('b',64),'google_organic','/guides/claude-code/',NOW()-INTERVAL '2 hours',NOW()+INTERVAL '30 days',NULL),
 (3,repeat('c',64),'direct','/',NOW()-INTERVAL '2 hours',NOW()+INTERVAL '30 days',NULL),
 (4,repeat('d',64),'other_search','/',NOW()-INTERVAL '40 days',NOW()-INTERVAL '10 days',NULL);
SELECT setval(pg_get_serial_sequence('acquisition_visits','id'),100,true);
INSERT INTO users(id,role,deleted_at) VALUES (11,'user',NULL),(12,'user',NULL),(13,'user',NULL),(14,'user',NULL),(15,'user',NULL),(16,'user',NOW()),(17,'admin',NULL),(18,'user',NULL);
INSERT INTO user_acquisition(user_id,visit_id,registered_at) VALUES (11,1,NOW()-INTERVAL '1 hour'),(12,1,NOW()-INTERVAL '1 hour'),(13,2,NOW()-INTERVAL '1 hour'),(14,3,NOW()-INTERVAL '1 hour'),(16,1,NOW()-INTERVAL '1 hour'),(17,1,NOW()-INTERVAL '1 hour'),(18,4,NOW()-INTERVAL '35 days');
INSERT INTO payment_orders VALUES
 (1,11,10,10,'balance','COMPLETED',NOW(),NOW()),
 (2,11,20,20,'balance','COMPLETED',NOW(),NOW()),
 (3,12,5,5,'balance','COMPLETED',NOW(),NOW()),
 (4,11,999,10,'balance','PENDING',NULL,NULL),
 (5,11,999,10,'balance','PAID',NOW(),NULL),
 (6,11,999,10,'balance','RECHARGING',NOW(),NULL),
 (7,11,999,10,'balance','REFUNDED',NOW(),NOW()),
 (8,11,999,10,'subscription','COMPLETED',NOW(),NOW()),
 (9,11,999,0,'balance','COMPLETED',NOW(),NOW()),
 (10,11,999,10,'balance','COMPLETED',NULL,NOW()),
 (11,11,999,10,'balance','COMPLETED',NOW(),NULL),
 (12,11,999,10,'balance','COMPLETED',NOW(),NOW()-INTERVAL '2 hours'),
 (13,11,999,10,'balance','COMPLETED',NOW(),NOW()+INTERVAL '1 day'),
 (14,16,999,10,'balance','COMPLETED',NOW(),NOW()),
 (15,17,999,10,'balance','COMPLETED',NOW(),NOW()),
 (16,18,999,10,'balance','COMPLETED',NOW(),NOW());
-- A replay cannot add a second copy of the same order.
INSERT INTO payment_orders VALUES (1,11,10,10,'balance','COMPLETED',NOW(),NOW()) ON CONFLICT (id) DO NOTHING;
