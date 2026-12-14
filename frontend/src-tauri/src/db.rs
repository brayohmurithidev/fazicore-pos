use chrono::Utc;
use rusqlite::{params, Connection, Result as SqlResult};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

pub struct DbState(pub Arc<Mutex<Connection>>);

// ── Shared structs ────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalProduct {
    pub id: i64,
    pub name: String,
    pub price: f64,
    pub cost: Option<f64>,
    pub sku: Option<String>,
    pub barcode: Option<String>,
    pub unit: String,
    pub category_id: Option<i64>,
    pub category_name: Option<String>,
    pub stock_quantity: f64,
    pub min_stock: f64,
    pub image_url: Option<String>,
    pub local_image_path: Option<String>,
    pub vat_rate: f64,
    pub is_active: bool,
    pub track_inventory: bool,
    pub is_local: bool,
    pub variant_count: i64,
    pub variants_json: Option<String>,
    pub units_json: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalUser {
    pub id: i64,
    pub name: String,
    pub role: String,
    pub is_active: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalCustomer {
    pub id: i64,
    pub name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub credit_balance: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalOrderItem {
    pub product_id: i64,
    pub name: String,
    pub sku: Option<String>,
    pub qty: f64,
    pub price: f64,
    pub cost: Option<f64>,
    pub vat_rate: f64,
    pub subtotal: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalOrder {
    pub id: String,
    pub total: f64,
    pub subtotal: f64,
    pub tax: f64,
    pub discount: f64,
    pub payment_method: String,
    pub amount_tendered: Option<f64>,
    pub change_due: Option<f64>,
    pub customer_id: Option<i64>,
    pub customer_name: Option<String>,
    pub cashier_id: Option<i64>,
    pub cashier_name: Option<String>,
    pub branch_id: Option<i64>,
    pub notes: Option<String>,
    pub items: Vec<LocalOrderItem>,
    pub created_at: String,
    /// Running receipt number (1, 2, 3...) given when the sale is saved. Older sales have none.
    #[serde(default)]
    pub receipt_no: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalCategory {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OfflineOrder {
    pub id: String,
    pub payload: String,
    pub branch_id: Option<i64>,
    pub status: String,
    pub error: Option<String>,
    pub created_at: String,
    pub synced_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncStatus {
    pub pending_count: i64,
    pub failed_count: i64,
    pub products_last_sync: Option<String>,
    pub customers_last_sync: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LocalSalesReport {
    pub total_sales: f64,
    pub total_orders: i64,
    pub total_tax: f64,
    pub total_discount: f64,
    pub top_products: Vec<TopProduct>,
    pub daily_totals: Vec<DailyTotal>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TopProduct {
    pub product_id: i64,
    pub name: String,
    pub qty_sold: f64,
    pub revenue: f64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DailyTotal {
    pub date: String,
    pub total: f64,
    pub orders: i64,
}

// ── Schema init ───────────────────────────────────────────────────────────────

pub fn init_db(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;

        CREATE TABLE IF NOT EXISTS products (
            id                INTEGER PRIMARY KEY,
            name              TEXT NOT NULL,
            price             REAL NOT NULL,
            cost              REAL,
            sku               TEXT,
            barcode           TEXT,
            unit              TEXT NOT NULL DEFAULT 'piece',
            category_id       INTEGER,
            category_name     TEXT,
            stock_quantity    REAL NOT NULL DEFAULT 0,
            min_stock         REAL NOT NULL DEFAULT 0,
            image_url         TEXT,
            vat_rate          REAL NOT NULL DEFAULT 0,
            is_active         INTEGER NOT NULL DEFAULT 1,
            track_inventory   INTEGER NOT NULL DEFAULT 1,
            last_updated      TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS customers (
            id              INTEGER PRIMARY KEY,
            name            TEXT NOT NULL,
            phone           TEXT,
            email           TEXT,
            credit_balance  REAL NOT NULL DEFAULT 0,
            last_updated    TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS offline_orders (
            id          TEXT PRIMARY KEY,
            payload     TEXT NOT NULL,
            branch_id   INTEGER,
            status      TEXT NOT NULL DEFAULT 'pending',
            error       TEXT,
            created_at  TEXT NOT NULL,
            synced_at   TEXT
        );

        CREATE TABLE IF NOT EXISTS sync_meta (
            key     TEXT PRIMARY KEY,
            value   TEXT NOT NULL
        );

        -- Standalone mode: local users with PIN auth
        CREATE TABLE IF NOT EXISTS local_users (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            name        TEXT NOT NULL,
            pin_hash    TEXT NOT NULL,
            role        TEXT NOT NULL DEFAULT 'cashier',
            is_active   INTEGER NOT NULL DEFAULT 1,
            created_at  TEXT NOT NULL
        );

        -- Standalone mode: committed orders (permanent history)
        CREATE TABLE IF NOT EXISTS local_orders (
            id              TEXT PRIMARY KEY,
            total           REAL NOT NULL,
            subtotal        REAL NOT NULL DEFAULT 0,
            tax             REAL NOT NULL DEFAULT 0,
            discount        REAL NOT NULL DEFAULT 0,
            payment_method  TEXT NOT NULL DEFAULT 'cash',
            amount_tendered REAL,
            change_due      REAL,
            customer_id     INTEGER,
            customer_name   TEXT,
            cashier_id      INTEGER,
            cashier_name    TEXT,
            branch_id       INTEGER,
            notes           TEXT,
            created_at      TEXT NOT NULL,
            receipt_no      INTEGER
        );

        CREATE TABLE IF NOT EXISTS local_order_items (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id    TEXT NOT NULL REFERENCES local_orders(id) ON DELETE CASCADE,
            product_id  INTEGER NOT NULL,
            name        TEXT NOT NULL,
            sku         TEXT,
            qty         REAL NOT NULL,
            price       REAL NOT NULL,
            cost        REAL,
            vat_rate    REAL NOT NULL DEFAULT 0,
            subtotal    REAL NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_local_orders_created ON local_orders(created_at);
        CREATE INDEX IF NOT EXISTS idx_local_order_items_order ON local_order_items(order_id);

        -- Standalone mode: product categories
        CREATE TABLE IF NOT EXISTS local_categories (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            name        TEXT NOT NULL,
            created_at  TEXT NOT NULL
        );

        -- Standalone mode: expenses and till shifts
        CREATE TABLE IF NOT EXISTS local_expenses (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            category    TEXT NOT NULL,
            amount      REAL NOT NULL,
            description TEXT,
            date        TEXT NOT NULL,
            recorded_by INTEGER,
            from_till   INTEGER NOT NULL DEFAULT 0,
            created_at  TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_local_expenses_date ON local_expenses(date);

        -- Standalone mode: who changed what (carried in backups with the rest of the file)
        CREATE TABLE IF NOT EXISTS local_audit (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id     INTEGER,
            user_name   TEXT,
            action      TEXT NOT NULL,
            entity_type TEXT,
            entity_id   INTEGER,
            entity_name TEXT,
            details     TEXT,
            created_at  TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS local_voids (
            order_id   TEXT PRIMARY KEY,
            reason     TEXT,
            voided_by  INTEGER,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS local_returns (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id      TEXT NOT NULL,
            item_id       INTEGER NOT NULL,
            product_id    INTEGER NOT NULL,
            qty           REAL NOT NULL,
            refund        REAL NOT NULL,
            restocked     INTEGER NOT NULL DEFAULT 0,
            reason        TEXT,
            returned_by   INTEGER,
            created_at    TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_local_returns_order ON local_returns(order_id);

        CREATE TABLE IF NOT EXISTS local_credit_payments (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_id    INTEGER NOT NULL,
            order_id       TEXT,
            amount         REAL NOT NULL,
            payment_method TEXT NOT NULL DEFAULT 'cash',
            mpesa_ref      TEXT,
            notes          TEXT,
            received_by    INTEGER,
            created_at     TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_local_credit_pay_cust ON local_credit_payments(customer_id);

        CREATE TABLE IF NOT EXISTS local_shifts (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id       INTEGER NOT NULL,
            user_name     TEXT,
            clock_in      TEXT NOT NULL,
            clock_out     TEXT,
            date          TEXT NOT NULL,
            opening_float REAL,
            closing_cash  REAL
        );
        ",
    )?;

    // Additive migrations — silently ignored if column already exists
    let _ = conn.execute_batch("ALTER TABLE products ADD COLUMN local_image_path TEXT");
    let _ = conn.execute_batch("ALTER TABLE products ADD COLUMN is_local INTEGER NOT NULL DEFAULT 0");
    let _ = conn.execute_batch("ALTER TABLE products ADD COLUMN variant_count INTEGER NOT NULL DEFAULT 0");
    let _ = conn.execute_batch("ALTER TABLE products ADD COLUMN variants_json TEXT");
    // Selling units (crate, pack of 6…) used to be dropped on the way in. Products already
    // cached have none, so when the column is first added, forget the catalogue cursor and
    // the next sync pulls everything again.
    if conn.execute_batch("ALTER TABLE products ADD COLUMN units_json TEXT").is_ok() {
        let _ = conn.execute_batch("DELETE FROM sync_meta WHERE key LIKE '%_cursor'");
    }
    let _ = conn.execute_batch("ALTER TABLE local_orders ADD COLUMN receipt_no INTEGER");
    let _ = conn.execute_batch("ALTER TABLE local_expenses ADD COLUMN from_till INTEGER NOT NULL DEFAULT 0");
    let _ = conn.execute_batch("ALTER TABLE customers ADD COLUMN is_local INTEGER NOT NULL DEFAULT 0");
    // One-time: variant stock inside cached parents could be stale (a variant's stock change did not
    // refresh its parent). Forget the catalogue cursor once so the next sync pulls everything fresh.
    let fixed: bool = conn
        .query_row("SELECT 1 FROM sync_meta WHERE key = 'fix_variant_stock_v1'", [], |_| Ok(true))
        .unwrap_or(false);
    if !fixed {
        let _ = conn.execute_batch(
            "DELETE FROM sync_meta WHERE key LIKE '%_cursor';
             INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('fix_variant_stock_v1', '1');",
        );
    }

    Ok(())
}

// ── PIN helpers ───────────────────────────────────────────────────────────────

pub fn hash_pin(pin: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(pin.as_bytes());
    format!("{:x}", hasher.finalize())
}

// ── Local users ───────────────────────────────────────────────────────────────

pub fn count_local_users(conn: &Connection) -> SqlResult<i64> {
    conn.query_row("SELECT COUNT(*) FROM local_users WHERE is_active = 1", [], |r| r.get(0))
}

pub fn create_local_user(
    conn: &Connection,
    name: &str,
    pin: &str,
    role: &str,
) -> SqlResult<LocalUser> {
    let now = Utc::now().to_rfc3339();
    let pin_hash = hash_pin(pin);
    conn.execute(
        "INSERT INTO local_users (name, pin_hash, role, created_at) VALUES (?1,?2,?3,?4)",
        params![name, pin_hash, role, now],
    )?;
    let id = conn.last_insert_rowid();
    Ok(LocalUser { id, name: name.to_string(), role: role.to_string(), is_active: true })
}

pub fn get_local_users(conn: &Connection) -> SqlResult<Vec<LocalUser>> {
    let mut stmt =
        conn.prepare("SELECT id, name, role, is_active FROM local_users ORDER BY name")?;
    let rows = stmt.query_map([], |row| {
        Ok(LocalUser {
            id: row.get(0)?,
            name: row.get(1)?,
            role: row.get(2)?,
            is_active: row.get::<_, i64>(3)? != 0,
        })
    })?;
    rows.collect()
}

pub fn verify_local_pin(conn: &Connection, user_id: i64, pin: &str) -> SqlResult<Option<LocalUser>> {
    let pin_hash = hash_pin(pin);
    let mut stmt = conn.prepare(
        "SELECT id, name, role, is_active FROM local_users
         WHERE id = ?1 AND pin_hash = ?2 AND is_active = 1",
    )?;
    let mut rows = stmt.query(params![user_id, pin_hash])?;
    Ok(rows.next()?.map(|row| {
        LocalUser {
            id: row.get(0).unwrap(),
            name: row.get(1).unwrap(),
            role: row.get(2).unwrap(),
            is_active: true,
        }
    }))
}

pub fn update_local_user(
    conn: &Connection,
    id: i64,
    name: &str,
    pin: Option<&str>,
    role: &str,
    is_active: bool,
) -> SqlResult<()> {
    if let Some(pin) = pin {
        let pin_hash = hash_pin(pin);
        conn.execute(
            "UPDATE local_users SET name=?1, pin_hash=?2, role=?3, is_active=?4 WHERE id=?5",
            params![name, pin_hash, role, is_active as i64, id],
        )?;
    } else {
        conn.execute(
            "UPDATE local_users SET name=?1, role=?2, is_active=?3 WHERE id=?4",
            params![name, role, is_active as i64, id],
        )?;
    }
    Ok(())
}

// ── Products ──────────────────────────────────────────────────────────────────

fn row_to_product(row: &rusqlite::Row<'_>) -> rusqlite::Result<LocalProduct> {
    Ok(LocalProduct {
        id: row.get(0)?,
        name: row.get(1)?,
        price: row.get(2)?,
        cost: row.get(3)?,
        sku: row.get(4)?,
        barcode: row.get(5)?,
        unit: row.get(6)?,
        category_id: row.get(7)?,
        category_name: row.get(8)?,
        stock_quantity: row.get(9)?,
        min_stock: row.get(10)?,
        image_url: row.get(11)?,
        local_image_path: row.get(12)?,
        vat_rate: row.get(13)?,
        is_active: row.get::<_, i64>(14)? != 0,
        track_inventory: row.get::<_, i64>(15)? != 0,
        is_local: row.get::<_, i64>(16)? != 0,
        variant_count: row.get(17)?,
        variants_json: row.get(18)?,
        units_json: row.get(19)?,
    })
}

pub fn upsert_products(conn: &Connection, products: &[LocalProduct]) -> SqlResult<()> {
    let now = Utc::now().to_rfc3339();
    let mut stmt = conn.prepare(
        "INSERT INTO products
            (id, name, price, cost, sku, barcode, unit, category_id, category_name,
             stock_quantity, min_stock, image_url, vat_rate, is_active, track_inventory,
             variant_count, variants_json, units_json, last_updated)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)
         ON CONFLICT(id) DO UPDATE SET
             name=excluded.name, price=excluded.price, cost=excluded.cost,
             sku=excluded.sku, barcode=excluded.barcode, unit=excluded.unit,
             category_id=excluded.category_id, category_name=excluded.category_name,
             stock_quantity=excluded.stock_quantity, min_stock=excluded.min_stock,
             image_url=excluded.image_url,
             local_image_path = CASE WHEN excluded.image_url IS products.image_url
                                     THEN products.local_image_path ELSE NULL END,
             vat_rate=excluded.vat_rate,
             is_active=excluded.is_active, track_inventory=excluded.track_inventory,
             variant_count=excluded.variant_count, variants_json=excluded.variants_json,
             units_json=excluded.units_json,
             last_updated=excluded.last_updated",
    )?;
    for p in products {
        stmt.execute(params![
            p.id, p.name, p.price, p.cost, p.sku, p.barcode, p.unit,
            p.category_id, p.category_name, p.stock_quantity, p.min_stock,
            p.image_url, p.vat_rate, p.is_active as i64, p.track_inventory as i64,
            p.variant_count, p.variants_json, p.units_json, now
        ])?;
    }
    Ok(())
}

pub fn get_products(conn: &Connection) -> SqlResult<Vec<LocalProduct>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, price, cost, sku, barcode, unit, category_id, category_name,
                stock_quantity, min_stock, image_url, local_image_path,
                vat_rate, is_active, track_inventory, is_local,
                COALESCE(variant_count, 0), variants_json, units_json
         FROM products WHERE is_active = 1 ORDER BY name",
    )?;
    let rows = stmt.query_map([], row_to_product)?;
    rows.collect()
}

pub fn get_products_needing_images(conn: &Connection) -> SqlResult<Vec<(i64, String)>> {
    let mut stmt = conn.prepare(
        "SELECT id, image_url FROM products
         WHERE image_url IS NOT NULL AND local_image_path IS NULL AND is_active = 1",
    )?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))?;
    rows.collect()
}

/// Drop synced products the server says are gone. Products created on this
/// till (`is_local`) are never touched.
pub fn delete_synced_products(conn: &Connection, ids: &[i64]) -> SqlResult<()> {
    let mut stmt = conn.prepare("DELETE FROM products WHERE id=?1 AND is_local=0")?;
    for id in ids {
        stmt.execute(params![id])?;
    }
    Ok(())
}

/// After a full catalogue pull: synced products not in the snapshot are gone upstream.
pub fn retain_synced_products(conn: &Connection, keep: &[i64]) -> SqlResult<()> {
    let keep: std::collections::HashSet<i64> = keep.iter().copied().collect();
    let existing: Vec<i64> = {
        let mut stmt = conn.prepare("SELECT id FROM products WHERE is_local=0")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        rows.collect::<SqlResult<Vec<i64>>>()?
    };
    let gone: Vec<i64> = existing.into_iter().filter(|id| !keep.contains(id)).collect();
    delete_synced_products(conn, &gone)
}

pub fn update_product_local_image(conn: &Connection, id: i64, path: &str) -> SqlResult<()> {
    conn.execute("UPDATE products SET local_image_path = ?1 WHERE id = ?2", params![path, id])?;
    Ok(())
}

/// Standalone variants get ids of `parent_id * VARIANT_BASE + n`, so they can never collide with a product id.
pub const VARIANT_BASE: i64 = 100_000;

/// Add `delta` (negative to take stock out) to a product's stock, or to a variant's stock inside its
/// parent. Never goes below zero. The parent's own number is kept equal to the sum of its variants.
pub fn bump_stock(conn: &Connection, id: i64, delta: f64) -> SqlResult<()> {
    let n = conn.execute(
        "UPDATE products SET stock_quantity = MAX(0, ROUND(stock_quantity + ?1, 3)) WHERE id = ?2",
        params![delta, id],
    )?;
    if n > 0 || id < VARIANT_BASE {
        return Ok(());
    }
    let parent = id / VARIANT_BASE;
    let json: Option<String> = conn
        .query_row("SELECT variants_json FROM products WHERE id = ?1", params![parent], |r| r.get(0))
        .ok()
        .flatten();
    let Some(json) = json else { return Ok(()) };
    let Ok(mut variants) = serde_json::from_str::<Vec<serde_json::Value>>(&json) else { return Ok(()) };
    let mut hit = false;
    for v in variants.iter_mut() {
        if v.get("id").and_then(|x| x.as_i64()) == Some(id) {
            let old = v.get("stock_quantity").and_then(|x| x.as_f64()).unwrap_or(0.0);
            let next = ((old + delta) * 1000.0).round() / 1000.0;
            v["stock_quantity"] = serde_json::json!(next.max(0.0));
            hit = true;
        }
    }
    if !hit {
        return Ok(());
    }
    let total: f64 = variants
        .iter()
        .filter(|v| v.get("is_active").and_then(|x| x.as_bool()).unwrap_or(true))
        .map(|v| v.get("stock_quantity").and_then(|x| x.as_f64()).unwrap_or(0.0))
        .sum();
    conn.execute(
        "UPDATE products SET variants_json = ?2, stock_quantity = ROUND(?3, 3) WHERE id = ?1",
        params![parent, serde_json::to_string(&variants).unwrap_or(json), total],
    )?;
    Ok(())
}

pub fn decrement_stock(conn: &Connection, product_id: i64, qty: f64) -> SqlResult<()> {
    bump_stock(conn, product_id, -qty)
}

pub fn local_create_product(
    conn: &Connection,
    name: &str,
    price: f64,
    cost: Option<f64>,
    sku: Option<&str>,
    barcode: Option<&str>,
    unit: &str,
    category_id: Option<i64>,
    category_name: Option<&str>,
    stock_quantity: f64,
    min_stock: f64,
    vat_rate: f64,
    track_inventory: bool,
) -> SqlResult<LocalProduct> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO products
            (name, price, cost, sku, barcode, unit, category_id, category_name,
             stock_quantity, min_stock, vat_rate, is_active, track_inventory, is_local, last_updated)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,1,?12,1,?13)",
        params![
            name, price, cost, sku, barcode, unit, category_id, category_name,
            stock_quantity, min_stock, vat_rate, track_inventory as i64, now
        ],
    )?;
    let id = conn.last_insert_rowid();
    Ok(LocalProduct {
        id, name: name.to_string(), price, cost, sku: sku.map(str::to_string),
        barcode: barcode.map(str::to_string), unit: unit.to_string(),
        category_id, category_name: category_name.map(str::to_string),
        stock_quantity, min_stock, image_url: None, local_image_path: None,
        vat_rate, is_active: true, track_inventory, is_local: true,
        variant_count: 0, variants_json: None, units_json: None,
    })
}

pub fn local_update_product(
    conn: &Connection,
    id: i64,
    name: &str,
    price: f64,
    cost: Option<f64>,
    sku: Option<&str>,
    barcode: Option<&str>,
    unit: &str,
    category_id: Option<i64>,
    category_name: Option<&str>,
    min_stock: f64,
    vat_rate: f64,
    is_active: bool,
    track_inventory: bool,
) -> SqlResult<()> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE products SET
            name=?1, price=?2, cost=?3, sku=?4, barcode=?5, unit=?6,
            category_id=?7, category_name=?8, min_stock=?9, vat_rate=?10,
            is_active=?11, track_inventory=?12, last_updated=?13
         WHERE id=?14",
        params![
            name, price, cost, sku, barcode, unit, category_id, category_name,
            min_stock, vat_rate, is_active as i64, track_inventory as i64, now, id
        ],
    )?;
    Ok(())
}

pub fn local_delete_product(conn: &Connection, id: i64) -> SqlResult<()> {
    conn.execute("UPDATE products SET is_active = 0 WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn local_adjust_inventory(conn: &Connection, product_id: i64, qty_change: f64) -> SqlResult<()> {
    bump_stock(conn, product_id, qty_change)
}

// ── Categories ────────────────────────────────────────────────────────────────

pub fn get_local_categories(conn: &Connection) -> SqlResult<Vec<LocalCategory>> {
    let mut stmt = conn.prepare("SELECT id, name FROM local_categories ORDER BY name")?;
    let rows = stmt.query_map([], |row| {
        Ok(LocalCategory { id: row.get(0)?, name: row.get(1)? })
    })?;
    rows.collect()
}

pub fn create_local_category(conn: &Connection, name: &str) -> SqlResult<LocalCategory> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT OR IGNORE INTO local_categories (name, created_at) VALUES (?1, ?2)",
        params![name, now],
    )?;
    let id: i64 = conn.query_row(
        "SELECT id FROM local_categories WHERE name = ?1",
        params![name],
        |r| r.get(0),
    )?;
    Ok(LocalCategory { id, name: name.to_string() })
}

pub fn local_set_units(conn: &Connection, product_id: i64, units_json: &str) -> SqlResult<()> {
    conn.execute("UPDATE products SET units_json=?2 WHERE id=?1", params![product_id, units_json])?;
    Ok(())
}

/// Replace a product's variants (JSON array). The parent's own stock and variant count follow the
/// active variants, so every screen that reads the parent shows the right total.
pub fn local_set_variants(conn: &Connection, product_id: i64, variants_json: &str) -> SqlResult<()> {
    let list: Vec<serde_json::Value> = serde_json::from_str(variants_json).unwrap_or_default();
    let active: Vec<&serde_json::Value> = list
        .iter()
        .filter(|v| v.get("is_active").and_then(|x| x.as_bool()).unwrap_or(true))
        .collect();
    let total: f64 = active.iter().map(|v| v.get("stock_quantity").and_then(|x| x.as_f64()).unwrap_or(0.0)).sum();
    if list.is_empty() {
        conn.execute("UPDATE products SET variants_json = NULL, variant_count = 0 WHERE id = ?1", params![product_id])?;
    } else if active.is_empty() {
        conn.execute(
            "UPDATE products SET variants_json = ?2, variant_count = 0 WHERE id = ?1",
            params![product_id, variants_json],
        )?;
    } else {
        conn.execute(
            "UPDATE products SET variants_json = ?2, variant_count = ?3, stock_quantity = ROUND(?4, 3) WHERE id = ?1",
            params![product_id, variants_json, active.len() as i64, total],
        )?;
    }
    Ok(())
}

pub fn update_local_category(conn: &Connection, id: i64, name: &str) -> SqlResult<()> {
    conn.execute("UPDATE local_categories SET name=?2 WHERE id=?1", params![id, name])?;
    conn.execute("UPDATE products SET category_name=?2 WHERE category_id=?1", params![id, name])?;
    Ok(())
}

/// Products in a deleted category stay, they just become uncategorised.
pub fn delete_local_category(conn: &Connection, id: i64) -> SqlResult<()> {
    conn.execute("UPDATE products SET category_id=NULL, category_name=NULL WHERE category_id=?1", params![id])?;
    conn.execute("DELETE FROM local_categories WHERE id=?1", params![id])?;
    Ok(())
}

// ── Customers ─────────────────────────────────────────────────────────────────

pub fn upsert_customers(conn: &Connection, customers: &[LocalCustomer]) -> SqlResult<()> {
    let now = Utc::now().to_rfc3339();
    let mut stmt = conn.prepare(
        "INSERT INTO customers (id, name, phone, email, credit_balance, last_updated)
         VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(id) DO UPDATE SET
             name=excluded.name, phone=excluded.phone, email=excluded.email,
             credit_balance=excluded.credit_balance, last_updated=excluded.last_updated",
    )?;
    for c in customers {
        stmt.execute(params![c.id, c.name, c.phone, c.email, c.credit_balance, now])?;
    }
    Ok(())
}

/// Drop customers the server says no longer exist.
pub fn delete_customers(conn: &Connection, ids: &[i64]) -> SqlResult<()> {
    let mut stmt = conn.prepare("DELETE FROM customers WHERE id=?1")?;
    for id in ids {
        stmt.execute(params![id])?;
    }
    Ok(())
}

/// After a full customer pull: anything not in the snapshot is gone upstream.
pub fn retain_customers(conn: &Connection, keep: &[i64]) -> SqlResult<()> {
    let keep: std::collections::HashSet<i64> = keep.iter().copied().collect();
    let existing: Vec<i64> = {
        let mut stmt = conn.prepare("SELECT id FROM customers")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        rows.collect::<SqlResult<Vec<i64>>>()?
    };
    let gone: Vec<i64> = existing.into_iter().filter(|id| !keep.contains(id)).collect();
    delete_customers(conn, &gone)
}

pub fn get_customers(conn: &Connection) -> SqlResult<Vec<LocalCustomer>> {
    let mut stmt =
        conn.prepare("SELECT id, name, phone, email, credit_balance FROM customers ORDER BY name")?;
    let rows = stmt.query_map([], |row| {
        Ok(LocalCustomer {
            id: row.get(0)?,
            name: row.get(1)?,
            phone: row.get(2)?,
            email: row.get(3)?,
            credit_balance: row.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn local_create_customer(
    conn: &Connection,
    name: &str,
    phone: Option<&str>,
    email: Option<&str>,
) -> SqlResult<LocalCustomer> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO customers (name, phone, email, credit_balance, is_local, last_updated)
         VALUES (?1,?2,?3,0,1,?4)",
        params![name, phone, email, now],
    )?;
    let id = conn.last_insert_rowid();
    Ok(LocalCustomer {
        id,
        name: name.to_string(),
        phone: phone.map(str::to_string),
        email: email.map(str::to_string),
        credit_balance: 0.0,
    })
}

pub fn local_update_customer(
    conn: &Connection,
    id: i64,
    name: &str,
    phone: Option<&str>,
    email: Option<&str>,
) -> SqlResult<()> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE customers SET name=?1, phone=?2, email=?3, last_updated=?4 WHERE id=?5",
        params![name, phone, email, now, id],
    )?;
    Ok(())
}

// ── Local committed orders ────────────────────────────────────────────────────

pub fn commit_local_order(conn: &Connection, order: &LocalOrder) -> SqlResult<i64> {
    let receipt_no: i64 = conn.query_row(
        "SELECT COALESCE(MAX(receipt_no), 0) + 1 FROM local_orders", [], |r| r.get(0),
    )?;
    conn.execute(
        "INSERT INTO local_orders
            (id, total, subtotal, tax, discount, payment_method,
             amount_tendered, change_due, customer_id, customer_name,
             cashier_id, cashier_name, branch_id, notes, created_at, receipt_no)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
        params![
            order.id, order.total, order.subtotal, order.tax, order.discount,
            order.payment_method, order.amount_tendered, order.change_due,
            order.customer_id, order.customer_name,
            order.cashier_id, order.cashier_name,
            order.branch_id, order.notes, order.created_at, receipt_no
        ],
    )?;
    for item in &order.items {
        conn.execute(
            "INSERT INTO local_order_items
                (order_id, product_id, name, sku, qty, price, cost, vat_rate, subtotal)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![
                order.id, item.product_id, item.name, item.sku,
                item.qty, item.price, item.cost, item.vat_rate, item.subtotal
            ],
        )?;
    }
    if order.payment_method == "credit" {
        if let Some(cid) = order.customer_id {
            recalc_credit_balance(conn, cid)?;
        }
    }
    Ok(receipt_no)
}

fn load_order_items(conn: &Connection, order_id: &str) -> SqlResult<Vec<LocalOrderItem>> {
    let mut stmt = conn.prepare(
        "SELECT product_id, name, sku, qty, price, cost, vat_rate, subtotal
         FROM local_order_items WHERE order_id = ?1 ORDER BY id",
    )?;
    let rows = stmt.query_map(params![order_id], |row| {
        Ok(LocalOrderItem {
            product_id: row.get(0)?,
            name: row.get(1)?,
            sku: row.get(2)?,
            qty: row.get(3)?,
            price: row.get(4)?,
            cost: row.get(5)?,
            vat_rate: row.get(6)?,
            subtotal: row.get(7)?,
        })
    })?;
    rows.collect()
}

pub fn get_local_orders(
    conn: &Connection,
    limit: i64,
    offset: i64,
    from_date: Option<&str>,
    to_date: Option<&str>,
) -> SqlResult<Vec<LocalOrder>> {
    let mut sql = "SELECT id, total, subtotal, tax, discount, payment_method,
                          amount_tendered, change_due, customer_id, customer_name,
                          cashier_id, cashier_name, branch_id, notes, created_at, receipt_no
                   FROM local_orders WHERE 1=1".to_string();
    if from_date.is_some() { sql.push_str(" AND created_at >= ?3"); }
    if to_date.is_some()   { sql.push_str(" AND created_at <= ?4"); }
    sql.push_str(" ORDER BY created_at DESC LIMIT ?1 OFFSET ?2");

    let mut stmt = conn.prepare(&sql)?;
    let map_row = |row: &rusqlite::Row<'_>| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, f64>(1)?,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
            row.get::<_, f64>(4)?,
            row.get::<_, String>(5)?,
            row.get::<_, Option<f64>>(6)?,
            row.get::<_, Option<f64>>(7)?,
            row.get::<_, Option<i64>>(8)?,
            row.get::<_, Option<String>>(9)?,
            row.get::<_, Option<i64>>(10)?,
            row.get::<_, Option<String>>(11)?,
            row.get::<_, Option<i64>>(12)?,
            row.get::<_, Option<String>>(13)?,
            row.get::<_, String>(14)?,
            row.get::<_, Option<i64>>(15)?,
        ))
    };

    let rows: Vec<_> = match (from_date, to_date) {
        (Some(f), Some(t)) => stmt.query_map(params![limit, offset, f, t], map_row)?.collect(),
        (Some(f), None)    => stmt.query_map(params![limit, offset, f],    map_row)?.collect(),
        (None,    Some(t)) => stmt.query_map(params![limit, offset, t],    map_row)?.collect(),
        (None,    None)    => stmt.query_map(params![limit, offset],        map_row)?.collect(),
    };

    let mut orders = Vec::new();
    for row in rows {
        let (id, total, subtotal, tax, discount, payment_method,
             amount_tendered, change_due, customer_id, customer_name,
             cashier_id, cashier_name, branch_id, notes, created_at, receipt_no) = row?;
        let items = load_order_items(conn, &id)?;
        orders.push(LocalOrder {
            id, total, subtotal, tax, discount, payment_method,
            amount_tendered, change_due, customer_id, customer_name,
            cashier_id, cashier_name, branch_id, notes, items, created_at, receipt_no,
        });
    }
    Ok(orders)
}

pub fn get_local_sales_report(
    conn: &Connection,
    from_date: &str,
    to_date: &str,
) -> SqlResult<LocalSalesReport> {
    let (total_sales, total_orders, total_tax, total_discount): (f64, i64, f64, f64) =
        conn.query_row(
            "SELECT COALESCE(SUM(total),0), COUNT(*), COALESCE(SUM(tax),0), COALESCE(SUM(discount),0)
             FROM local_orders WHERE created_at >= ?1 AND created_at <= ?2
               AND id NOT IN (SELECT order_id FROM local_voids)",
            params![from_date, to_date],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;

    let mut top_stmt = conn.prepare(
        "SELECT i.product_id, i.name, SUM(i.qty) as qty, SUM(i.subtotal) as rev
         FROM local_order_items i
         JOIN local_orders o ON o.id = i.order_id
         WHERE o.created_at >= ?1 AND o.created_at <= ?2 AND o.id NOT IN (SELECT order_id FROM local_voids)
         GROUP BY i.product_id, i.name ORDER BY rev DESC LIMIT 10",
    )?;
    let top_products = top_stmt
        .query_map(params![from_date, to_date], |row| {
            Ok(TopProduct {
                product_id: row.get(0)?,
                name: row.get(1)?,
                qty_sold: row.get(2)?,
                revenue: row.get(3)?,
            })
        })?
        .collect::<SqlResult<_>>()?;

    let mut daily_stmt = conn.prepare(
        "SELECT date(created_at, 'localtime') as day, SUM(total), COUNT(*)
         FROM local_orders WHERE created_at >= ?1 AND created_at <= ?2 AND id NOT IN (SELECT order_id FROM local_voids)
         GROUP BY day ORDER BY day",
    )?;
    let daily_totals = daily_stmt
        .query_map(params![from_date, to_date], |row| {
            Ok(DailyTotal { date: row.get(0)?, total: row.get(1)?, orders: row.get(2)? })
        })?
        .collect::<SqlResult<_>>()?;

    Ok(LocalSalesReport { total_sales, total_orders, total_tax, total_discount, top_products, daily_totals })
}

// ── Offline order queue (sync-based orders) ────────────────────────────────────

/// Stable per-install device id, created on first use and kept in `sync_meta`.
fn device_id(conn: &Connection) -> SqlResult<String> {
    let existing: Option<String> = conn
        .query_row("SELECT value FROM sync_meta WHERE key='device_id'", [], |r| r.get(0))
        .ok();
    if let Some(id) = existing {
        return Ok(id);
    }
    let id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sync_meta (key, value) VALUES ('device_id', ?1)",
        params![id],
    )?;
    Ok(id)
}

/// Next till-side receipt ref, e.g. `A3F9-000123`: first four hex digits of the
/// device id plus a counter that only goes up on this device. Matches the
/// mobile app's format so the server can find any printed receipt.
fn next_receipt_ref(conn: &Connection, device_id: &str) -> SqlResult<String> {
    let current: i64 = conn
        .query_row("SELECT value FROM sync_meta WHERE key='receipt_counter'", [], |r| {
            r.get::<_, String>(0)
        })
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let next = current + 1;
    conn.execute(
        "INSERT INTO sync_meta (key, value) VALUES ('receipt_counter', ?1)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![next.to_string()],
    )?;
    let hex: String = device_id
        .chars()
        .filter(|c| *c != '-')
        .collect::<String>()
        .to_uppercase();
    let code = if hex.len() >= 4 { hex[..4].to_string() } else { format!("{hex:0<4}") };
    Ok(format!("{code}-{next:06}"))
}

/// Queue a till sale for sync. The payload is stamped as a fact the till has
/// already handed to the customer (`recorded_at_till`), with the device id,
/// a device receipt ref and the time it was rung up, so the server records it
/// even if stock has since changed.
pub fn create_offline_order(
    conn: &Connection,
    payload: &str,
    branch_id: Option<i64>,
) -> SqlResult<String> {
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let device = device_id(conn)?;
    let receipt_ref = next_receipt_ref(conn, &device)?;

    let mut body: serde_json::Value = serde_json::from_str(payload)
        .unwrap_or_else(|_| serde_json::Value::Object(Default::default()));
    if let Some(obj) = body.as_object_mut() {
        obj.insert("recorded_at_till".into(), true.into());
        obj.insert("offline".into(), true.into());
        obj.insert("device_id".into(), device.into());
        obj.insert("receipt_ref".into(), receipt_ref.into());
        obj.insert("client_created_at".into(), now.clone().into());
    }
    let stamped = if body.is_object() { body.to_string() } else { payload.to_string() };

    conn.execute(
        "INSERT INTO offline_orders (id, payload, branch_id, status, created_at)
         VALUES (?1, ?2, ?3, 'pending', ?4)",
        params![id, stamped, branch_id, now],
    )?;
    Ok(id)
}

pub fn get_pending_orders(conn: &Connection) -> SqlResult<Vec<OfflineOrder>> {
    let mut stmt = conn.prepare(
        "SELECT id, payload, branch_id, status, error, created_at, synced_at
         FROM offline_orders WHERE status IN ('pending','failed') ORDER BY created_at",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(OfflineOrder {
            id: row.get(0)?,
            payload: row.get(1)?,
            branch_id: row.get(2)?,
            status: row.get(3)?,
            error: row.get(4)?,
            created_at: row.get(5)?,
            synced_at: row.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn mark_order_synced(conn: &Connection, id: &str) -> SqlResult<()> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE offline_orders SET status='synced', synced_at=?1, error=NULL WHERE id=?2",
        params![now, id],
    )?;
    Ok(())
}

pub fn mark_order_failed(conn: &Connection, id: &str, error: &str) -> SqlResult<()> {
    conn.execute(
        "UPDATE offline_orders SET status='failed', error=?1 WHERE id=?2",
        params![error, id],
    )?;
    Ok(())
}

pub fn mark_order_syncing(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.execute("UPDATE offline_orders SET status='syncing' WHERE id=?1", params![id])?;
    Ok(())
}

// ── Sync metadata ─────────────────────────────────────────────────────────────

pub fn get_meta(conn: &Connection, key: &str) -> SqlResult<Option<String>> {
    let mut stmt = conn.prepare("SELECT value FROM sync_meta WHERE key=?1")?;
    let mut rows = stmt.query(params![key])?;
    Ok(rows.next()?.map(|r| r.get(0)).transpose()?)
}

/// Change-log cursors are stored as `<branch>:<cursor>` so a till that
/// switches branch starts over instead of trusting another branch's cursor.
pub fn get_cursor(conn: &Connection, key: &str, branch: i64) -> Option<i64> {
    let v = get_meta(conn, key).ok().flatten()?;
    let (b, c) = v.split_once(':')?;
    if b.parse::<i64>().ok()? != branch {
        return None;
    }
    c.parse().ok()
}

pub fn set_cursor(conn: &Connection, key: &str, branch: i64, cursor: i64) -> SqlResult<()> {
    set_meta(conn, key, &format!("{branch}:{cursor}"))
}

pub fn set_meta(conn: &Connection, key: &str, value: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO sync_meta (key, value) VALUES (?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    )?;
    Ok(())
}

/// Wipe the server-synced tenant mirror so a different org never sees the
/// previous shop's catalogue. Called when the logged-in org changes.
/// Sync watermarks are reset so the next sync pulls a fresh full snapshot.
/// Pending offline orders are intentionally left untouched.
pub fn clear_synced_data(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "DELETE FROM products;
         DELETE FROM customers;
         DELETE FROM local_categories;
         DELETE FROM sync_meta WHERE key LIKE '%last_sync%' OR key LIKE '%_cursor';",
    )?;
    Ok(())
}

pub fn get_sync_status(conn: &Connection) -> SqlResult<SyncStatus> {
    let pending_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM offline_orders WHERE status IN ('pending','syncing')",
        [],
        |r| r.get(0),
    )?;
    let failed_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM offline_orders WHERE status='failed'",
        [],
        |r| r.get(0),
    )?;
    Ok(SyncStatus {
        pending_count,
        failed_count,
        products_last_sync: get_meta(conn, "products_last_sync")?,
        customers_last_sync: get_meta(conn, "customers_last_sync")?,
    })
}

// ── Standalone mode: expenses and shifts ─────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalExpense {
    pub id: i64,
    pub category: String,
    pub amount: f64,
    pub description: Option<String>,
    pub date: String,
    pub recorded_by: Option<i64>,
    pub from_till: bool,
    pub created_at: String,
}

fn expense_row(r: &rusqlite::Row) -> SqlResult<LocalExpense> {
    Ok(LocalExpense {
        id: r.get(0)?, category: r.get(1)?, amount: r.get(2)?, description: r.get(3)?,
        date: r.get(4)?, recorded_by: r.get(5)?, from_till: r.get::<_, i64>(6)? != 0, created_at: r.get(7)?,
    })
}

pub fn local_create_expense(
    conn: &Connection, category: &str, amount: f64, description: Option<&str>, date: &str, by: Option<i64>, from_till: bool,
) -> SqlResult<LocalExpense> {
    conn.execute(
        "INSERT INTO local_expenses (category, amount, description, date, recorded_by, from_till, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![category, amount, description, date, by, from_till as i64, Utc::now().to_rfc3339()],
    )?;
    let id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, category, amount, description, date, recorded_by, from_till, created_at FROM local_expenses WHERE id=?1",
        params![id], expense_row,
    )
}

pub fn local_get_expenses(
    conn: &Connection, from: Option<&str>, to: Option<&str>, category: Option<&str>,
) -> SqlResult<Vec<LocalExpense>> {
    let mut stmt = conn.prepare(
        "SELECT id, category, amount, description, date, recorded_by, from_till, created_at FROM local_expenses
         WHERE (?1 IS NULL OR date >= ?1) AND (?2 IS NULL OR date <= ?2) AND (?3 IS NULL OR category = ?3)
         ORDER BY date DESC, id DESC",
    )?;
    let rows = stmt.query_map(params![from, to, category], expense_row)?.collect::<SqlResult<Vec<_>>>()?;
    Ok(rows)
}

pub fn local_update_expense(
    conn: &Connection, id: i64, category: Option<&str>, amount: Option<f64>, description: Option<&str>, date: Option<&str>, from_till: Option<bool>,
) -> SqlResult<()> {
    conn.execute(
        "UPDATE local_expenses SET category = COALESCE(?2, category), amount = COALESCE(?3, amount),
         description = COALESCE(?4, description), date = COALESCE(?5, date), from_till = COALESCE(?6, from_till) WHERE id=?1",
        params![id, category, amount, description, date, from_till.map(|b| b as i64)],
    )?;
    Ok(())
}

pub fn local_delete_expense(conn: &Connection, id: i64) -> SqlResult<()> {
    conn.execute("DELETE FROM local_expenses WHERE id=?1", params![id])?;
    Ok(())
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalShift {
    pub id: i64,
    pub user_id: i64,
    pub user_name: Option<String>,
    pub clock_in: String,
    pub clock_out: Option<String>,
    pub date: String,
    pub opening_float: Option<f64>,
    pub closing_cash: Option<f64>,
    /// opening float + cash sales and cash credit payments taken during the shift, less cash refunds and till expenses
    pub expected_cash: f64,
    /// expenses ticked "paid from the till" by this person on the shift's day
    pub till_expenses: f64,
}

const SHIFT_SELECT: &str = "SELECT s.id, s.user_id, s.user_name, s.clock_in, s.clock_out, s.date, s.opening_float, s.closing_cash,
    COALESCE(s.opening_float, 0) + COALESCE((SELECT SUM(o.total)
        FROM local_orders o WHERE o.payment_method = 'cash' AND o.cashier_id = s.user_id
        AND o.id NOT IN (SELECT order_id FROM local_voids)
        AND o.created_at >= s.clock_in AND (s.clock_out IS NULL OR o.created_at <= s.clock_out)), 0)
    - COALESCE((SELECT SUM(r.refund) FROM local_returns r JOIN local_orders o2 ON o2.id = r.order_id
        WHERE o2.payment_method = 'cash' AND r.returned_by = s.user_id AND o2.id NOT IN (SELECT order_id FROM local_voids)
        AND r.created_at >= s.clock_in AND (s.clock_out IS NULL OR r.created_at <= s.clock_out)), 0)
    + COALESCE((SELECT SUM(p.amount) FROM local_credit_payments p
        WHERE p.payment_method = 'cash' AND p.received_by = s.user_id
        AND p.created_at >= s.clock_in AND (s.clock_out IS NULL OR p.created_at <= s.clock_out)), 0)
    - COALESCE((SELECT SUM(e.amount) FROM local_expenses e WHERE e.from_till = 1 AND e.recorded_by = s.user_id AND e.date = s.date), 0),
    COALESCE((SELECT SUM(e.amount) FROM local_expenses e WHERE e.from_till = 1 AND e.recorded_by = s.user_id AND e.date = s.date), 0)
    FROM local_shifts s";

fn shift_row(r: &rusqlite::Row) -> SqlResult<LocalShift> {
    Ok(LocalShift {
        id: r.get(0)?, user_id: r.get(1)?, user_name: r.get(2)?, clock_in: r.get(3)?, clock_out: r.get(4)?,
        date: r.get(5)?, opening_float: r.get(6)?, closing_cash: r.get(7)?, expected_cash: r.get(8)?, till_expenses: r.get(9)?,
    })
}

pub fn local_get_shift(conn: &Connection, id: i64) -> SqlResult<LocalShift> {
    conn.query_row(&format!("{SHIFT_SELECT} WHERE s.id=?1"), params![id], shift_row)
}

/// Clock in. A shift already open for this person is reused, so a restart never double-books.
pub fn local_clock_in(conn: &Connection, user_id: i64, user_name: &str, clock_in: &str, date: &str) -> SqlResult<LocalShift> {
    let open: Option<i64> = conn
        .query_row("SELECT id FROM local_shifts WHERE user_id=?1 AND clock_out IS NULL ORDER BY id DESC LIMIT 1",
            params![user_id], |r| r.get(0)).ok();
    let id = match open {
        Some(id) => id,
        None => {
            conn.execute(
                "INSERT INTO local_shifts (user_id, user_name, clock_in, date) VALUES (?1,?2,?3,?4)",
                params![user_id, user_name, clock_in, date],
            )?;
            conn.last_insert_rowid()
        }
    };
    local_get_shift(conn, id)
}

pub fn local_set_opening_float(conn: &Connection, id: i64, amount: f64) -> SqlResult<LocalShift> {
    conn.execute("UPDATE local_shifts SET opening_float=?2 WHERE id=?1", params![id, amount])?;
    local_get_shift(conn, id)
}

pub fn local_clock_out(conn: &Connection, id: i64, clock_out: &str, closing_cash: Option<f64>) -> SqlResult<LocalShift> {
    conn.execute(
        "UPDATE local_shifts SET clock_out=?2, closing_cash=?3 WHERE id=?1",
        params![id, clock_out, closing_cash],
    )?;
    local_get_shift(conn, id)
}

pub fn local_get_shifts(conn: &Connection, for_date: Option<&str>) -> SqlResult<Vec<LocalShift>> {
    let mut stmt = conn.prepare(&format!("{SHIFT_SELECT} WHERE (?1 IS NULL OR s.date = ?1) ORDER BY s.id DESC LIMIT 500"))?;
    let rows = stmt.query_map(params![for_date], shift_row)?.collect::<SqlResult<Vec<_>>>()?;
    Ok(rows)
}

// ── Standalone mode: returns ──────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalReturnLine {
    /// 1-based position of the item in the order (the same order the receipt lists them)
    pub item_index: i64,
    pub qty: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalReturnResult {
    pub refund_amount: f64,
    pub refund_method: String,
}

/// Record a return against a finished sale. Refund is the item's share of what was paid,
/// so a line discount is respected. Cannot return more than was sold, across several returns.
pub fn local_return_items(
    conn: &Connection, order_id: &str, lines: &[LocalReturnLine], reason: Option<&str>, restock: bool, by: Option<i64>,
) -> SqlResult<LocalReturnResult> {
    let method: String = conn.query_row(
        "SELECT payment_method FROM local_orders WHERE id=?1", params![order_id], |r| r.get(0))?;
    let mut items = conn.prepare(
        "SELECT id, product_id, qty, subtotal FROM local_order_items WHERE order_id=?1 ORDER BY id")?;
    let items: Vec<(i64, i64, f64, f64)> = items
        .query_map(params![order_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<SqlResult<_>>()?;
    let tx = conn.unchecked_transaction()?;
    let mut total = 0.0;
    for l in lines {
        if l.qty <= 0.0 { continue; }
        let (item_id, product_id, sold, subtotal) = *items
            .get((l.item_index - 1).max(0) as usize)
            .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
        let already: f64 = tx.query_row(
            "SELECT COALESCE(SUM(qty),0) FROM local_returns WHERE order_id=?1 AND item_id=?2",
            params![order_id, item_id], |r| r.get(0))?;
        if already + l.qty > sold + 1e-9 {
            return Err(rusqlite::Error::InvalidParameterName("Cannot return more than was sold".into()));
        }
        let refund = if sold > 0.0 { (subtotal * l.qty / sold * 100.0).round() / 100.0 } else { 0.0 };
        tx.execute(
            "INSERT INTO local_returns (order_id, item_id, product_id, qty, refund, restocked, reason, returned_by, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![order_id, item_id, product_id, l.qty, refund, restock as i64, reason, by, Utc::now().to_rfc3339()],
        )?;
        if restock {
            bump_stock(&tx, product_id, l.qty)?;
        }
        total += refund;
    }
    tx.commit()?;
    recalc_order_customer(conn, order_id)?;
    Ok(LocalReturnResult { refund_amount: total, refund_method: method })
}

/// How much of each item (by 1-based position) has already come back.
pub fn local_returned_qty(conn: &Connection, order_id: &str) -> SqlResult<Vec<(i64, f64)>> {
    let mut st = conn.prepare(
        "SELECT i.id, COALESCE((SELECT SUM(qty) FROM local_returns r WHERE r.order_id=i.order_id AND r.item_id=i.id),0)
         FROM local_order_items i WHERE i.order_id=?1 ORDER BY i.id")?;
    let rows: Vec<f64> = st.query_map(params![order_id], |r| r.get::<_, f64>(1))?.collect::<SqlResult<_>>()?;
    Ok(rows.into_iter().enumerate().map(|(i, q)| (i as i64 + 1, q)).collect())
}

/// Void a whole sale: put back what is still out (items not already returned with restock), and
/// take it out of reports and the till. Returns the stock changes' count; errors if already voided.
pub fn local_void_order(conn: &Connection, order_id: &str, reason: Option<&str>, by: Option<i64>) -> SqlResult<()> {
    let already: i64 = conn.query_row("SELECT COUNT(*) FROM local_voids WHERE order_id=?1", params![order_id], |r| r.get(0))?;
    if already > 0 {
        return Err(rusqlite::Error::InvalidParameterName("This sale is already voided".into()));
    }
    let tx = conn.unchecked_transaction()?;
    let mut st = tx.prepare(
        "SELECT i.product_id, i.qty - COALESCE((SELECT SUM(r.qty) FROM local_returns r
            WHERE r.order_id=i.order_id AND r.item_id=i.id AND r.restocked=1), 0)
         FROM local_order_items i WHERE i.order_id=?1")?;
    let back: Vec<(i64, f64)> = st.query_map(params![order_id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<SqlResult<_>>()?;
    drop(st);
    for (pid, qty) in back {
        if qty > 0.0 {
            bump_stock(&tx, pid, qty)?;
        }
    }
    tx.execute(
        "INSERT INTO local_voids (order_id, reason, voided_by, created_at) VALUES (?1,?2,?3,?4)",
        params![order_id, reason, by, Utc::now().to_rfc3339()],
    )?;
    tx.commit()?;
    recalc_order_customer(conn, order_id)
}

pub fn local_get_voids(conn: &Connection) -> SqlResult<Vec<(String, Option<String>)>> {
    let mut st = conn.prepare("SELECT order_id, reason FROM local_voids")?;
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<SqlResult<Vec<_>>>()?;
    Ok(rows)
}


// ── Customer credit (standalone) ──────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalCreditInvoice {
    pub id: String,
    pub total: f64,
    pub paid: f64,
    pub outstanding: f64,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalCreditPayment {
    pub id: i64,
    pub customer_id: i64,
    pub order_id: Option<String>,
    pub amount: f64,
    pub payment_method: String,
    pub mpesa_ref: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
}

/// What each credit sale still owes, oldest first. A payment aimed at one sale goes there first;
/// everything else is spread over the oldest unpaid sales. Voided sales drop out, returns reduce a sale.
pub fn local_credit_invoices(conn: &Connection, customer_id: i64) -> SqlResult<Vec<LocalCreditInvoice>> {
    let mut st = conn.prepare(
        "SELECT o.id, o.total - COALESCE((SELECT SUM(r.refund) FROM local_returns r WHERE r.order_id = o.id), 0), o.created_at
         FROM local_orders o
         WHERE o.customer_id = ?1 AND o.payment_method = 'credit'
           AND o.id NOT IN (SELECT order_id FROM local_voids)
         ORDER BY o.created_at, o.id")?;
    let mut list: Vec<LocalCreditInvoice> = st
        .query_map(params![customer_id], |r| {
            let net: f64 = r.get(1)?;
            Ok(LocalCreditInvoice { id: r.get(0)?, total: net.max(0.0), paid: 0.0, outstanding: 0.0, created_at: r.get(2)? })
        })?
        .collect::<SqlResult<_>>()?;
    let mut pay = conn.prepare("SELECT order_id, amount FROM local_credit_payments WHERE customer_id = ?1 ORDER BY id")?;
    let pays: Vec<(Option<String>, f64)> = pay
        .query_map(params![customer_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    let mut loose = 0.0;
    for (oid, amt) in pays {
        match oid.and_then(|id| list.iter().position(|i| i.id == id)) {
            Some(ix) => {
                let room = list[ix].total - list[ix].paid;
                let put = amt.min(room.max(0.0));
                list[ix].paid += put;
                loose += amt - put;
            }
            None => loose += amt,
        }
    }
    for inv in list.iter_mut() {
        if loose <= 0.0 { break; }
        let put = loose.min(inv.total - inv.paid);
        if put > 0.0 { inv.paid += put; loose -= put; }
    }
    for inv in list.iter_mut() {
        inv.paid = (inv.paid * 100.0).round() / 100.0;
        inv.outstanding = ((inv.total - inv.paid).max(0.0) * 100.0).round() / 100.0;
    }
    Ok(list)
}

/// Keep the customer's stored balance equal to what is still owed.
pub fn recalc_credit_balance(conn: &Connection, customer_id: i64) -> SqlResult<f64> {
    let owed: f64 = local_credit_invoices(conn, customer_id)?.iter().map(|i| i.outstanding).sum();
    conn.execute("UPDATE customers SET credit_balance = ?2 WHERE id = ?1", params![customer_id, owed])?;
    Ok(owed)
}

fn recalc_order_customer(conn: &Connection, order_id: &str) -> SqlResult<()> {
    let cid: Option<i64> = conn
        .query_row(
            "SELECT customer_id FROM local_orders WHERE id = ?1 AND payment_method = 'credit'",
            params![order_id], |r| r.get(0))
        .ok()
        .flatten();
    if let Some(cid) = cid {
        recalc_credit_balance(conn, cid)?;
    }
    Ok(())
}

pub fn local_record_credit_payment(
    conn: &Connection, customer_id: i64, amount: f64, method: &str, mpesa_ref: Option<&str>,
    order_id: Option<&str>, notes: Option<&str>, by: Option<i64>,
) -> SqlResult<f64> {
    if amount <= 0.0 {
        return Err(rusqlite::Error::InvalidParameterName("Enter a valid amount".into()));
    }
    let owed: f64 = local_credit_invoices(conn, customer_id)?.iter().map(|i| i.outstanding).sum();
    if amount > owed + 0.01 {
        return Err(rusqlite::Error::InvalidParameterName("Amount is more than the customer owes".into()));
    }
    conn.execute(
        "INSERT INTO local_credit_payments (customer_id, order_id, amount, payment_method, mpesa_ref, notes, received_by, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![customer_id, order_id, amount, method, mpesa_ref, notes, by, Utc::now().to_rfc3339()],
    )?;
    recalc_credit_balance(conn, customer_id)
}

pub fn local_credit_payments(conn: &Connection, customer_id: i64) -> SqlResult<Vec<LocalCreditPayment>> {
    let mut st = conn.prepare(
        "SELECT id, customer_id, order_id, amount, payment_method, mpesa_ref, notes, created_at
         FROM local_credit_payments WHERE customer_id = ?1 ORDER BY id DESC")?;
    let rows = st
        .query_map(params![customer_id], |r| Ok(LocalCreditPayment {
            id: r.get(0)?, customer_id: r.get(1)?, order_id: r.get(2)?, amount: r.get(3)?,
            payment_method: r.get(4)?, mpesa_ref: r.get(5)?, notes: r.get(6)?, created_at: r.get(7)?,
        }))?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows)
}

#[cfg(test)]
mod credit_tests {
    use super::*;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE customers (id INTEGER PRIMARY KEY, credit_balance REAL NOT NULL DEFAULT 0);
             INSERT INTO customers VALUES (1, 0);
             CREATE TABLE local_orders (id TEXT PRIMARY KEY, total REAL, payment_method TEXT, customer_id INTEGER, created_at TEXT);
             CREATE TABLE local_voids (order_id TEXT PRIMARY KEY);
             CREATE TABLE local_returns (order_id TEXT, refund REAL);
             CREATE TABLE local_credit_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, order_id TEXT,
               amount REAL NOT NULL, payment_method TEXT NOT NULL, mpesa_ref TEXT, notes TEXT, received_by INTEGER, created_at TEXT NOT NULL);
             INSERT INTO local_orders VALUES ('a', 1000, 'credit', 1, '2026-01-01');
             INSERT INTO local_orders VALUES ('b', 500, 'credit', 1, '2026-01-02');
             INSERT INTO local_orders VALUES ('c', 700, 'cash', 1, '2026-01-03');",
        ).unwrap();
        c
    }

    #[test]
    fn balance_payments_oldest_first_and_targeted() {
        let c = conn();
        assert_eq!(recalc_credit_balance(&c, 1).unwrap(), 1500.0);
        assert_eq!(local_record_credit_payment(&c, 1, 400.0, "cash", None, None, None, None).unwrap(), 1100.0);
        let inv = local_credit_invoices(&c, 1).unwrap();
        assert_eq!((inv[0].outstanding, inv[1].outstanding), (600.0, 500.0));
        // aim at the newer sale
        local_record_credit_payment(&c, 1, 500.0, "cash", None, Some("b"), None, None).unwrap();
        let inv = local_credit_invoices(&c, 1).unwrap();
        assert_eq!((inv[0].outstanding, inv[1].outstanding), (600.0, 0.0));
    }

    #[test]
    fn overpay_is_refused_and_void_or_return_lowers_what_is_owed() {
        let c = conn();
        recalc_credit_balance(&c, 1).unwrap();
        assert!(local_record_credit_payment(&c, 1, 1600.0, "cash", None, None, None, None).is_err());
        c.execute("INSERT INTO local_voids VALUES ('a')", []).unwrap();
        assert_eq!(recalc_credit_balance(&c, 1).unwrap(), 500.0);
        c.execute("INSERT INTO local_returns VALUES ('b', 200)", []).unwrap();
        assert_eq!(recalc_credit_balance(&c, 1).unwrap(), 300.0);
    }
}

#[cfg(test)]
mod variant_stock_tests {
    use super::*;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE products (id INTEGER PRIMARY KEY, stock_quantity REAL NOT NULL DEFAULT 0, variants_json TEXT);
             INSERT INTO products VALUES (7, 0, '[{\"id\":700001,\"name\":\"S\",\"stock_quantity\":4,\"is_active\":true},{\"id\":700002,\"name\":\"M\",\"stock_quantity\":6,\"is_active\":true}]');
             INSERT INTO products VALUES (8, 5, NULL);",
        ).unwrap();
        c
    }

    fn stock_of(c: &Connection, vid: i64) -> f64 {
        let j: String = c.query_row("SELECT variants_json FROM products WHERE id=7", [], |r| r.get(0)).unwrap();
        let v: Vec<serde_json::Value> = serde_json::from_str(&j).unwrap();
        v.iter().find(|x| x["id"] == vid).unwrap()["stock_quantity"].as_f64().unwrap()
    }

    #[test]
    fn variant_stock_moves_and_parent_shows_the_sum() {
        let c = conn();
        decrement_stock(&c, 700001, 3.0).unwrap();
        assert_eq!(stock_of(&c, 700001), 1.0);
        assert_eq!(stock_of(&c, 700002), 6.0);
        let parent: f64 = c.query_row("SELECT stock_quantity FROM products WHERE id=7", [], |r| r.get(0)).unwrap();
        assert_eq!(parent, 7.0);
        local_adjust_inventory(&c, 700002, 4.0).unwrap();
        assert_eq!(stock_of(&c, 700002), 10.0);
    }

    #[test]
    fn never_below_zero_and_plain_products_and_unknown_ids_still_work() {
        let c = conn();
        decrement_stock(&c, 700001, 99.0).unwrap();
        assert_eq!(stock_of(&c, 700001), 0.0);
        decrement_stock(&c, 8, 2.0).unwrap();
        let p: f64 = c.query_row("SELECT stock_quantity FROM products WHERE id=8", [], |r| r.get(0)).unwrap();
        assert_eq!(p, 3.0);
        decrement_stock(&c, 900009, 1.0).unwrap(); // no such variant: ignored, as before
    }
}

#[cfg(test)]
mod local_return_tests {
    use super::*;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE products (id INTEGER PRIMARY KEY, stock_quantity REAL NOT NULL);
             CREATE TABLE local_orders (id TEXT PRIMARY KEY, total REAL, payment_method TEXT NOT NULL);
             CREATE TABLE local_order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL,
               product_id INTEGER NOT NULL, qty REAL NOT NULL, subtotal REAL NOT NULL);
             CREATE TABLE local_returns (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL, item_id INTEGER NOT NULL,
               product_id INTEGER NOT NULL, qty REAL NOT NULL, refund REAL NOT NULL, restocked INTEGER NOT NULL DEFAULT 0,
               reason TEXT, returned_by INTEGER, created_at TEXT NOT NULL);
             CREATE TABLE local_voids (order_id TEXT PRIMARY KEY, reason TEXT, voided_by INTEGER, created_at TEXT NOT NULL);
             INSERT INTO products VALUES (1, 10), (2, 5);
             INSERT INTO local_orders VALUES ('o1', 280, 'cash');
             INSERT INTO local_order_items (order_id, product_id, qty, subtotal) VALUES ('o1',1,4,200), ('o1',2,2,80);",
        ).unwrap();
        c
    }

    #[test]
    fn refunds_share_and_restocks() {
        let c = conn();
        let r = local_return_items(&c, "o1", &[LocalReturnLine { item_index: 1, qty: 1.0 }], None, true, Some(1)).unwrap();
        assert_eq!(r.refund_amount, 50.0);
        assert_eq!(r.refund_method, "cash");
        let st: f64 = c.query_row("SELECT stock_quantity FROM products WHERE id=1", [], |r| r.get(0)).unwrap();
        assert_eq!(st, 11.0);
    }

    #[test]
    fn void_restocks_what_is_still_out_and_only_once() {
        let c = conn();
        local_return_items(&c, "o1", &[LocalReturnLine { item_index: 1, qty: 1.0 }], None, true, None).unwrap(); // stock 10 -> 11
        local_void_order(&c, "o1", Some("mistake"), Some(1)).unwrap(); // puts back 3 of item 1 and 2 of item 2
        let s1: f64 = c.query_row("SELECT stock_quantity FROM products WHERE id=1", [], |r| r.get(0)).unwrap();
        let s2: f64 = c.query_row("SELECT stock_quantity FROM products WHERE id=2", [], |r| r.get(0)).unwrap();
        assert_eq!((s1, s2), (14.0, 7.0));
        assert!(local_void_order(&c, "o1", None, None).is_err());
        assert_eq!(local_get_voids(&c).unwrap().len(), 1);
    }

    #[test]
    fn no_restock_when_not_asked_and_cannot_over_return() {
        let c = conn();
        local_return_items(&c, "o1", &[LocalReturnLine { item_index: 2, qty: 2.0 }], Some("faulty"), false, None).unwrap();
        let st: f64 = c.query_row("SELECT stock_quantity FROM products WHERE id=2", [], |r| r.get(0)).unwrap();
        assert_eq!(st, 5.0);
        assert!(local_return_items(&c, "o1", &[LocalReturnLine { item_index: 2, qty: 0.5 }], None, true, None).is_err());
        // failed return leaves stock alone
        let st: f64 = c.query_row("SELECT stock_quantity FROM products WHERE id=2", [], |r| r.get(0)).unwrap();
        assert_eq!(st, 5.0);
        assert_eq!(local_returned_qty(&c, "o1").unwrap(), vec![(1, 0.0), (2, 2.0)]);
    }
}

#[cfg(test)]
mod local_expense_shift_tests {
    use super::*;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE local_orders (id TEXT PRIMARY KEY, total REAL NOT NULL, payment_method TEXT NOT NULL,
               change_due REAL, cashier_id INTEGER, created_at TEXT NOT NULL);
             CREATE TABLE local_returns (order_id TEXT, refund REAL, returned_by INTEGER, created_at TEXT);
             CREATE TABLE local_voids (order_id TEXT PRIMARY KEY, reason TEXT, voided_by INTEGER, created_at TEXT NOT NULL);
             CREATE TABLE local_expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, amount REAL NOT NULL,
               description TEXT, date TEXT NOT NULL, recorded_by INTEGER, from_till INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
             CREATE TABLE local_credit_payments (customer_id INTEGER, amount REAL, payment_method TEXT, received_by INTEGER, created_at TEXT);
             CREATE TABLE local_shifts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, user_name TEXT,
               clock_in TEXT NOT NULL, clock_out TEXT, date TEXT NOT NULL, opening_float REAL, closing_cash REAL);",
        ).unwrap();
        c
    }

    #[test]
    fn expenses_filter_update_delete() {
        let c = conn();
        let a = local_create_expense(&c, "Rent", 500.0, None, "2026-12-01", Some(1), false).unwrap();
        local_create_expense(&c, "Fuel", 100.0, Some("van"), "2026-12-05", None, false).unwrap();
        assert_eq!(local_get_expenses(&c, None, None, None).unwrap().len(), 2);
        assert_eq!(local_get_expenses(&c, Some("2026-12-03"), None, None).unwrap().len(), 1);
        assert_eq!(local_get_expenses(&c, None, None, Some("Rent")).unwrap().len(), 1);
        local_update_expense(&c, a.id, None, Some(600.0), None, None, None).unwrap();
        assert_eq!(local_get_expenses(&c, None, None, Some("Rent")).unwrap()[0].amount, 600.0);
        local_delete_expense(&c, a.id).unwrap();
        assert_eq!(local_get_expenses(&c, None, None, None).unwrap().len(), 1);
    }

    #[test]
    fn shift_reuses_open_shift_and_counts_cash_sales() {
        let c = conn();
        let s = local_clock_in(&c, 7, "Amina", "2026-12-10T08:00:00Z", "2026-12-10").unwrap();
        assert_eq!(local_clock_in(&c, 7, "Amina", "2026-12-10T09:00:00Z", "2026-12-10").unwrap().id, s.id);
        local_set_opening_float(&c, s.id, 1000.0).unwrap();
        for (id, total, m, who, at) in [
            ("a", 300.0, "cash", 7, "2026-12-10T09:00:00Z"),
            ("b", 200.0, "mpesa", 7, "2026-12-10T09:30:00Z"),
            ("c", 50.0, "cash", 8, "2026-12-10T09:40:00Z"),
            ("d", 70.0, "cash", 7, "2026-12-11T09:40:00Z"),
        ] {
            c.execute("INSERT INTO local_orders (id,total,payment_method,cashier_id,created_at) VALUES (?1,?2,?3,?4,?5)",
                params![id, total, m, who, at]).unwrap();
        }
        c.execute("INSERT INTO local_returns VALUES ('a', 40.0, 7, '2026-12-10T10:00:00Z')", []).unwrap();
        local_create_expense(&c, "Fuel", 60.0, None, "2026-12-10", Some(7), true).unwrap(); // from the till
        local_create_expense(&c, "Rent", 900.0, None, "2026-12-10", Some(7), false).unwrap(); // bank, not the till
        let out = local_clock_out(&c, s.id, "2026-12-10T17:00:00Z", Some(1200.0)).unwrap();
        assert_eq!(out.till_expenses, 60.0);
        assert_eq!(out.expected_cash, 1200.0);
        assert_eq!(out.closing_cash, Some(1200.0));
        // after clock-out a new clock-in makes a fresh shift
        assert_ne!(local_clock_in(&c, 7, "Amina", "2026-12-11T08:00:00Z", "2026-12-11").unwrap().id, s.id);
        assert_eq!(local_get_shifts(&c, Some("2026-12-10")).unwrap().len(), 1);
    }
}

#[cfg(test)]
mod offline_order_tests {
    use super::*;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE offline_orders (id TEXT PRIMARY KEY, payload TEXT NOT NULL,
               branch_id INTEGER, status TEXT NOT NULL DEFAULT 'pending', error TEXT,
               created_at TEXT NOT NULL, synced_at TEXT);",
        )
        .unwrap();
        c
    }

    fn payload_of(c: &Connection, id: &str) -> serde_json::Value {
        let p: String = c
            .query_row("SELECT payload FROM offline_orders WHERE id=?1", params![id], |r| r.get(0))
            .unwrap();
        serde_json::from_str(&p).unwrap()
    }

    #[test]
    fn stamps_offline_flags_and_keeps_payload() {
        let c = conn();
        let id = create_offline_order(&c, r#"{"total":100}"#, Some(1)).unwrap();
        let p = payload_of(&c, &id);
        assert_eq!(p["total"], 100);
        assert_eq!(p["recorded_at_till"], true);
        assert_eq!(p["offline"], true);
        assert!(p["client_created_at"].is_string());
        assert!(p["device_id"].as_str().unwrap().len() >= 32);
    }

    #[test]
    fn receipt_refs_count_up_on_one_device() {
        let c = conn();
        let a = create_offline_order(&c, "{}", None).unwrap();
        let b = create_offline_order(&c, "{}", None).unwrap();
        let (pa, pb) = (payload_of(&c, &a), payload_of(&c, &b));
        assert_eq!(pa["device_id"], pb["device_id"]);
        let ra = pa["receipt_ref"].as_str().unwrap();
        let rb = pb["receipt_ref"].as_str().unwrap();
        assert!(ra.ends_with("-000001"), "{ra}");
        assert!(rb.ends_with("-000002"), "{rb}");
        assert_eq!(ra.len(), 11);
    }

    #[test]
    fn fractional_stock_survives_sales_and_adjustments() {
        let c = Connection::open_in_memory().unwrap();
        init_db(&c).unwrap();
        let p = local_create_product(
            &c, "Sugar", 200.0, None, None, None, "kg", None, None, 10.0, 2.5, 0.0, true,
        )
        .unwrap();
        decrement_stock(&c, p.id, 0.1).unwrap();
        decrement_stock(&c, p.id, 0.2).unwrap();
        local_adjust_inventory(&c, p.id, 0.25).unwrap();
        let after = get_products(&c).unwrap();
        let got = after.iter().find(|x| x.id == p.id).unwrap();
        assert_eq!(got.stock_quantity, 9.95);
        assert_eq!(got.min_stock, 2.5);
    }

    #[test]
    fn deletes_and_snapshots_spare_local_products_and_track_cursors() {
        let c = Connection::open_in_memory().unwrap();
        init_db(&c).unwrap();
        let local = local_create_product(&c, "Mine", 5.0, None, None, None, "pc", None, None, 1.0, 0.0, 0.0, true).unwrap();
        let mk = |id: i64| LocalProduct {
            id, name: format!("P{id}"), price: 1.0, cost: None, sku: None, barcode: None,
            unit: "kg".into(), category_id: None, category_name: None, stock_quantity: 1.5,
            min_stock: 0.0, image_url: None, local_image_path: None, vat_rate: 0.0,
            is_active: true, track_inventory: true, is_local: false, variant_count: 0, variants_json: None, units_json: None,
        };
        upsert_products(&c, &[mk(1001), mk(1002), mk(1003)]).unwrap();
        delete_synced_products(&c, &[1001, local.id]).unwrap();
        retain_synced_products(&c, &[1002]).unwrap();
        let ids: Vec<i64> = get_products(&c).unwrap().iter().map(|p| p.id).collect();
        assert!(ids.contains(&local.id), "a till-local product must survive");
        assert!(ids.contains(&1002));
        assert!(!ids.contains(&1001) && !ids.contains(&1003));

        assert_eq!(get_cursor(&c, "catalog_cursor", 3), None);
        set_cursor(&c, "catalog_cursor", 3, 42).unwrap();
        assert_eq!(get_cursor(&c, "catalog_cursor", 3), Some(42));
        assert_eq!(get_cursor(&c, "catalog_cursor", 4), None, "another branch must not reuse it");
        clear_synced_data(&c).unwrap();
        assert_eq!(get_cursor(&c, "catalog_cursor", 3), None, "switching org resets cursors");
    }

    #[test]
    fn customer_delta_helpers() {
        let c = Connection::open_in_memory().unwrap();
        init_db(&c).unwrap();
        let mk = |id: i64| LocalCustomer { id, name: format!("C{id}"), phone: None, email: None, credit_balance: 0.0 };
        upsert_customers(&c, &[mk(1), mk(2), mk(3)]).unwrap();
        delete_customers(&c, &[1]).unwrap();
        retain_customers(&c, &[2]).unwrap();
        let ids: Vec<i64> = get_customers(&c).unwrap().iter().map(|x| x.id).collect();
        assert_eq!(ids, vec![2]);
    }
}

#[cfg(test)]
mod receipt_number_tests {
    use super::*;

    fn order(id: &str) -> LocalOrder {
        LocalOrder {
            id: id.to_string(), total: 100.0, subtotal: 100.0, tax: 0.0, discount: 0.0,
            payment_method: "cash".into(), amount_tendered: Some(100.0), change_due: Some(0.0),
            customer_id: None, customer_name: None, cashier_id: None, cashier_name: None,
            branch_id: None, notes: None, items: vec![], created_at: "2026-12-14T10:00:00Z".into(),
            receipt_no: None,
        }
    }

    #[test]
    fn receipt_numbers_run_one_two_three_and_survive_reads() {
        let c = Connection::open_in_memory().unwrap();
        init_db(&c).unwrap();
        assert_eq!(commit_local_order(&c, &order("a")).unwrap(), 1);
        assert_eq!(commit_local_order(&c, &order("b")).unwrap(), 2);
        assert_eq!(commit_local_order(&c, &order("c")).unwrap(), 3);
        let all = get_local_orders(&c, 10, 0, None, None).unwrap();
        let mut nos: Vec<i64> = all.iter().filter_map(|o| o.receipt_no).collect();
        nos.sort();
        assert_eq!(nos, vec![1, 2, 3]);
    }
}

#[cfg(test)]
mod set_variants_tests {
    use super::*;

    #[test]
    fn parent_follows_its_active_variants() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE products (id INTEGER PRIMARY KEY, stock_quantity REAL NOT NULL DEFAULT 0, variants_json TEXT, variant_count INTEGER NOT NULL DEFAULT 0);
             INSERT INTO products (id, stock_quantity) VALUES (7, 3);",
        ).unwrap();
        let j = r#"[{"id":700001,"stock_quantity":4,"is_active":true},{"id":700002,"stock_quantity":6,"is_active":true},{"id":700003,"stock_quantity":9,"is_active":false}]"#;
        local_set_variants(&c, 7, j).unwrap();
        let (n, st): (i64, f64) = c.query_row("SELECT variant_count, stock_quantity FROM products WHERE id=7", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((n, st), (2, 10.0));
        local_set_variants(&c, 7, "[]").unwrap();
        let n: i64 = c.query_row("SELECT variant_count FROM products WHERE id=7", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }
}


// ── Standalone mode: audit trail ──────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LocalAuditEntry {
    pub id: i64,
    pub user_id: Option<i64>,
    pub user_name: Option<String>,
    pub action: String,
    pub entity_type: Option<String>,
    pub entity_id: Option<i64>,
    pub entity_name: Option<String>,
    pub details: Option<serde_json::Value>,
    pub created_at: String,
}

/// The signed-in person, set by the app at sign-in as "id|name" (kept in the same file as everything else).
fn audit_actor(conn: &Connection) -> (Option<i64>, Option<String>) {
    let raw = get_meta(conn, "setting:audit_actor").ok().flatten().unwrap_or_default();
    match raw.split_once('|') {
        Some((id, name)) => (id.parse().ok(), Some(name.to_string())),
        None => (None, None),
    }
}

/// Records one entry. Never fails the action it describes.
pub fn audit_log(
    conn: &Connection, action: &str, entity_type: &str, entity_id: Option<i64>, entity_name: Option<&str>,
    details: serde_json::Value,
) {
    let (uid, uname) = audit_actor(conn);
    let _ = conn.execute(
        "INSERT INTO local_audit (user_id, user_name, action, entity_type, entity_id, entity_name, details, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![uid, uname, action, entity_type, entity_id, entity_name, details.to_string(), Utc::now().to_rfc3339()],
    );
}

/// Audit entry written for a named person who is NOT signed in (a lockout or PIN reset).
pub fn audit_event_as(conn: &Connection, action: &str, user_id: i64, user_name: &str, details: serde_json::Value) -> Result<(), String> {
    if !["user.locked_out", "user.pin_reset", "auth.login_failed"].contains(&action) {
        return Err("Unknown audit event".into());
    }
    conn.execute(
        "INSERT INTO local_audit (user_id, user_name, action, entity_type, entity_id, entity_name, details, created_at)
         VALUES (?1,?2,?3,'user',?1,?2,?4,?5)",
        params![user_id, user_name, action, details.to_string(), Utc::now().to_rfc3339()],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn local_get_audit(
    conn: &Connection, action_prefix: Option<&str>, user_id: Option<i64>, from: Option<&str>, to: Option<&str>, limit: i64,
) -> SqlResult<Vec<LocalAuditEntry>> {
    let mut stmt = conn.prepare(
        "SELECT id, user_id, user_name, action, entity_type, entity_id, entity_name, details, created_at FROM local_audit
         WHERE (?1 IS NULL OR action LIKE ?1 || '%') AND (?2 IS NULL OR user_id = ?2)
           AND (?3 IS NULL OR created_at >= ?3) AND (?4 IS NULL OR created_at < ?4)
         ORDER BY id DESC LIMIT ?5",
    )?;
    let rows = stmt.query_map(params![action_prefix, user_id, from, to, limit], |r| {
        let d: Option<String> = r.get(7)?;
        Ok(LocalAuditEntry {
            id: r.get(0)?, user_id: r.get(1)?, user_name: r.get(2)?, action: r.get(3)?, entity_type: r.get(4)?,
            entity_id: r.get(5)?, entity_name: r.get(6)?,
            details: d.and_then(|t| serde_json::from_str(&t).ok()), created_at: r.get(8)?,
        })
    })?;
    rows.collect()
}

/// {field: [old, new]} for the values that differ
fn changed(pairs: Vec<(&str, serde_json::Value, serde_json::Value)>) -> serde_json::Value {
    let mut m = serde_json::Map::new();
    for (k, old, new) in pairs {
        if old != new {
            m.insert(k.to_string(), serde_json::json!([old, new]));
        }
    }
    serde_json::Value::Object(m)
}

/// Update a product and record what changed (name, price, cost, ...).
#[allow(clippy::too_many_arguments)]
pub fn local_update_product_audited(
    conn: &Connection, id: i64, name: &str, price: f64, cost: Option<f64>, sku: Option<&str>, barcode: Option<&str>,
    unit: &str, category_id: Option<i64>, category_name: Option<&str>, min_stock: f64, vat_rate: f64,
    is_active: bool, track_inventory: bool,
) -> SqlResult<()> {
    use serde_json::json;
    let old = conn.query_row(
        "SELECT name, price, cost, min_stock, vat_rate, is_active FROM products WHERE id=?1", params![id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?, r.get::<_, Option<f64>>(2)?, r.get::<_, f64>(3)?, r.get::<_, f64>(4)?, r.get::<_, i64>(5)?)),
    ).ok();
    local_update_product(conn, id, name, price, cost, sku, barcode, unit, category_id, category_name, min_stock, vat_rate, is_active, track_inventory)?;
    if let Some((on, op, oc, om, ov, oa)) = old {
        let ch = changed(vec![
            ("name", json!(on), json!(name)), ("price", json!(op), json!(price)), ("cost", json!(oc), json!(cost)),
            ("min_stock", json!(om), json!(min_stock)), ("vat_rate", json!(ov), json!(vat_rate)),
            ("is_active", json!(oa != 0), json!(is_active)),
        ]);
        if ch.as_object().map(|m| !m.is_empty()).unwrap_or(false) {
            let action = if op != price { "product.price_changed" } else { "product.updated" };
            audit_log(conn, action, "product", Some(id), Some(name), json!({ "changes": ch }));
        }
    }
    Ok(())
}

pub fn product_name(conn: &Connection, id: i64) -> Option<String> {
    conn.query_row("SELECT name FROM products WHERE id=?1", params![id], |r| r.get(0)).ok()
}

#[cfg(test)]
mod audit_tests {
    use super::*;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        init_db(&c).unwrap();
        c
    }

    #[test]
    fn lockout_and_reset_are_recorded_for_the_named_person() {
        let c = mem();
        audit_event_as(&c, "user.locked_out", 3, "Brian", serde_json::json!({})).unwrap();
        audit_event_as(&c, "user.pin_reset", 3, "Brian", serde_json::json!({ "how": "reset code" })).unwrap();
        assert!(audit_event_as(&c, "product.deleted", 3, "Brian", serde_json::json!({})).is_err());
        let log = local_get_audit(&c, Some("user."), None, None, None, 50).unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].action, "user.pin_reset");
        assert_eq!(log[1].user_name.as_deref(), Some("Brian"));
    }

    #[test]
    fn price_change_is_recorded_with_old_and_new_and_who() {
        let c = mem();
        set_meta(&c, "setting:audit_actor", "7|Mary").unwrap();
        let p = local_create_product(&c, "Soda", 60.0, Some(45.0), None, None, "piece", None, None, 10.0, 5.0, 0.16, true).unwrap();
        local_update_product_audited(&c, p.id, "Soda", 70.0, Some(45.0), None, None, "piece", None, None, 5.0, 0.16, true, true).unwrap();
        // nothing changed -> nothing recorded
        local_update_product_audited(&c, p.id, "Soda", 70.0, Some(45.0), None, None, "piece", None, None, 5.0, 0.16, true, true).unwrap();
        let log = local_get_audit(&c, None, None, None, None, 50).unwrap();
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].action, "product.price_changed");
        assert_eq!(log[0].user_name.as_deref(), Some("Mary"));
        assert_eq!(log[0].details.as_ref().unwrap()["changes"]["price"], serde_json::json!([60.0, 70.0]));
        let by_prefix = local_get_audit(&c, Some("stock."), None, None, None, 50).unwrap();
        assert!(by_prefix.is_empty());
    }
}
