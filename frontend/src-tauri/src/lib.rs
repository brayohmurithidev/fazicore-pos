mod branch_server;
mod db;
mod sync;

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

use std::path::PathBuf;

use db::{DbState, SyncStatus};
use sync::{SyncConfig, SyncConfigState, SyncResult};

pub struct BranchServerState(pub Mutex<Option<branch_server::RunningServer>>);

pub struct ImageDirState(pub PathBuf);

// On Windows, spawning a console program (powershell/cmd) pops a visible black
// window. CREATE_NO_WINDOW suppresses it so detection/printing runs silently.
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ── Printing commands ─────────────────────────────────────────────────────────

#[tauri::command]
fn list_system_printers() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        // Enumerate via the Win32 spooler API (EnumPrinters) instead of shelling
        // out to PowerShell — no console-window flash, and it can't be broken by
        // the CREATE_NO_WINDOW flag interfering with stdout capture.
        use windows::Win32::Graphics::Printing::{
            EnumPrintersW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W,
        };
        use windows::core::PCWSTR;
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let mut needed: u32 = 0;
            let mut count: u32 = 0;
            // First call discovers the required buffer size (returns an error).
            let _ = EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count);
            if needed == 0 {
                return Vec::new();
            }
            // Use a u64-backed buffer so it's 8-byte aligned for PRINTER_INFO_4W
            // (which contains pointers).
            let mut backing: Vec<u64> = vec![0u64; ((needed as usize) + 7) / 8];
            let buf =
                std::slice::from_raw_parts_mut(backing.as_mut_ptr() as *mut u8, needed as usize);
            if EnumPrintersW(flags, PCWSTR::null(), 4, Some(buf), &mut needed, &mut count).is_err() {
                return Vec::new();
            }
            let infos =
                std::slice::from_raw_parts(backing.as_ptr() as *const PRINTER_INFO_4W, count as usize);
            return infos
                .iter()
                .filter_map(|p| {
                    if p.pPrinterName.is_null() {
                        None
                    } else {
                        p.pPrinterName.to_string().ok()
                    }
                })
                .filter(|s| !s.is_empty())
                .collect();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let stdout = std::process::Command::new("lpstat")
            .args(["-a"])
            .output()
            .map(|o| o.stdout)
            .unwrap_or_default();
        String::from_utf8_lossy(&stdout)
            .lines()
            .filter_map(|l| l.split_whitespace().next().map(str::to_string))
            .collect()
    }
}

#[tauri::command]
fn print_raw_cups(printer: String, data: Vec<u8>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        print_raw_windows(&printer, &data)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let tmp = std::env::temp_dir().join(format!("fazi_receipt_{millis}.bin"));
        std::fs::write(&tmp, &data).map_err(|e| e.to_string())?;
        let status = std::process::Command::new("lp")
            .args(["-d", &printer, "-o", "raw"])
            .arg(&tmp)
            .status()
            .map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&tmp);
        if status.success() { Ok(()) } else { Err(format!("lp failed: {status}")) }
    }
}

/// Send raw ESC/POS bytes to a Windows printer via the print spooler
/// (OpenPrinter → StartDocPrinter "RAW" → WritePrinter → EndDoc).
#[cfg(target_os = "windows")]
fn print_raw_windows(printer: &str, data: &[u8]) -> Result<(), String> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, OpenPrinterW, StartDocPrinterW,
        StartPagePrinter, WritePrinter, DOC_INFO_1W,
    };
    use windows::Win32::Foundation::HANDLE;

    let mut printer_w: Vec<u16> = printer.encode_utf16().chain(std::iter::once(0)).collect();
    let mut doc_w: Vec<u16> = "Fazistore POS Receipt".encode_utf16().chain(std::iter::once(0)).collect();
    let mut raw_w: Vec<u16> = "RAW".encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        let mut handle = HANDLE::default();
        OpenPrinterW(PCWSTR(printer_w.as_ptr()), &mut handle, None)
            .map_err(|e| format!("OpenPrinter failed: {e}"))?;

        let doc_info = DOC_INFO_1W {
            pDocName: PWSTR(doc_w.as_mut_ptr()),
            pOutputFile: PWSTR::null(),
            pDatatype: PWSTR(raw_w.as_mut_ptr()),
        };

        let job = StartDocPrinterW(handle, 1, &doc_info);
        if job == 0 {
            let _ = ClosePrinter(handle);
            return Err("StartDocPrinter failed".into());
        }

        let result = (|| -> Result<(), String> {
            StartPagePrinter(handle).ok().map_err(|e| format!("StartPagePrinter failed: {e}"))?;
            let mut written: u32 = 0;
            WritePrinter(handle, data.as_ptr() as *const _, data.len() as u32, &mut written)
                .ok()
                .map_err(|e| format!("WritePrinter failed: {e}"))?;
            EndPagePrinter(handle).ok().map_err(|e| format!("EndPagePrinter failed: {e}"))?;
            Ok(())
        })();

        let _ = EndDocPrinter(handle);
        let _ = ClosePrinter(handle);
        result
    }
}

#[tauri::command]
fn save_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| e.to_string())
}

/// A daily safety copy kept inside the app's own folder (the last 7 are kept). It protects against
/// a damaged database or a bad restore; it does not protect against the disk itself failing.
#[tauri::command]
fn auto_backup(app: tauri::AppHandle, db: tauri::State<DbState>) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
    let dest = dir.join(format!("auto-{}.db", secs));
    {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        conn.execute("VACUUM INTO ?1", rusqlite::params![dest.to_string_lossy().to_string()])
            .map_err(|e| e.to_string())?;
    }
    let mut files: Vec<_> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("auto-"))
        .map(|e| e.path())
        .collect();
    files.sort(); // names carry the time, so oldest first
    while files.len() > 7 {
        let _ = std::fs::remove_file(files.remove(0));
    }
    Ok(dest.to_string_lossy().to_string())
}

/// A stable id for this computer, used (hashed) to tie an offline licence to it.
#[tauri::command]
fn machine_id() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let out = std::process::Command::new("reg")
            .args(["query", r"HKLM\SOFTWARE\Microsoft\Cryptography", "/v", "MachineGuid"])
            .output()
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        return text
            .split_whitespace()
            .last()
            .map(|s| s.to_string())
            .filter(|s| s.len() >= 8)
            .ok_or_else(|| "Could not read this computer's id".to_string());
    }
    #[cfg(not(target_os = "windows"))]
    {
        for p in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
            if let Ok(t) = std::fs::read_to_string(p) {
                let t = t.trim().to_string();
                if t.len() >= 8 {
                    return Ok(t);
                }
            }
        }
        let out = std::process::Command::new("ioreg")
            .args(["-rd1", "-c", "IOPlatformExpertDevice"])
            .output()
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        text.lines()
            .find(|l| l.contains("IOPlatformUUID"))
            .and_then(|l| l.split('"').nth(3))
            .map(|s| s.to_string())
            .ok_or_else(|| "Could not read this computer's id".to_string())
    }
}

#[tauri::command]
fn backup_database(db: tauri::State<DbState>, dest: String) -> Result<(), String> {
    // A consistent copy of everything on this computer, taken while the app is running.
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&dest); // VACUUM INTO refuses an existing file
    conn.execute("VACUUM INTO ?1", rusqlite::params![dest]).map_err(|e| e.to_string())?;
    Ok(())
}

/// Stage a backup to be swapped in the next time the app starts. Returns the text of the
/// "<backup>.pending.json" file saved beside it, if there is one.
#[tauri::command]
fn restore_database(app: tauri::AppHandle, src: String) -> Result<Option<String>, String> {
    let check = rusqlite::Connection::open_with_flags(&src, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    check
        .query_row("SELECT count(*) FROM products", [], |r| r.get::<_, i64>(0))
        .map_err(|_| "This file is not a Fazistore POS backup.".to_string())?;
    drop(check);
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::copy(&src, dir.join("fazipos.restore.db")).map_err(|e| e.to_string())?;
    Ok(std::fs::read_to_string(format!("{}.pending.json", src)).ok())
}

#[tauri::command]
fn save_binary_file(path: String, data: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, data).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_html_preview(html: String) -> Result<(), String> {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let path = std::env::temp_dir().join(format!("fazi_print_{millis}.html"));
    std::fs::write(&path, html.as_bytes()).map_err(|e| e.to_string())?;

    #[cfg(target_os = "macos")]
    std::process::Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    std::process::Command::new("cmd")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/c", "start", "", &path.to_string_lossy().to_string()])
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    std::process::Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;

    Ok(())
}

// ── Offline DB commands ───────────────────────────────────────────────────────

#[tauri::command]
fn db_get_products(db: tauri::State<DbState>) -> Result<Vec<db::LocalProduct>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_products(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn db_get_customers(db: tauri::State<DbState>) -> Result<Vec<db::LocalCustomer>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_customers(&conn).map_err(|e| e.to_string())
}

/// Queue a sale for later sync. Also decrements local stock immediately.
#[tauri::command]
fn db_create_offline_order(
    db: tauri::State<DbState>,
    payload: String,
    branch_id: Option<i64>,
    items: Vec<(i64, f64)>,
) -> Result<String, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let order_id = db::create_offline_order(&conn, &payload, branch_id)
        .map_err(|e| e.to_string())?;
    for (product_id, qty) in items {
        db::decrement_stock(&conn, product_id, qty).map_err(|e| e.to_string())?;
    }
    Ok(order_id)
}

#[tauri::command]
fn db_get_sync_status(db: tauri::State<DbState>) -> Result<SyncStatus, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_sync_status(&conn).map_err(|e| e.to_string())
}

// ── Standalone / local-mode commands ─────────────────────────────────────────

// Auth

#[tauri::command]
fn local_count_users(db: tauri::State<DbState>) -> Result<i64, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::count_local_users(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_get_users(db: tauri::State<DbState>) -> Result<Vec<db::LocalUser>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_local_users(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_create_user(
    db: tauri::State<DbState>,
    name: String,
    pin: String,
    role: String,
) -> Result<db::LocalUser, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let u = db::create_local_user(&conn, &name, &pin, &role).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "user.created", "user", Some(u.id), Some(&name), serde_json::json!({ "role": role }));
    Ok(u)
}

#[tauri::command]
fn local_update_user(
    db: tauri::State<DbState>,
    id: i64,
    name: String,
    pin: Option<String>,
    role: String,
    is_active: bool,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::update_local_user(&conn, id, &name, pin.as_deref(), &role, is_active)
        .map_err(|e| e.to_string())?;
    // The PIN itself is never written down, only that it changed.
    db::audit_log(&conn, "user.updated", "user", Some(id), Some(&name), serde_json::json!({
        "role": role, "active": is_active, "pin": if pin.is_some() { "changed" } else { "unchanged" } }));
    Ok(())
}

#[tauri::command]
fn local_verify_pin(
    db: tauri::State<DbState>,
    user_id: i64,
    pin: String,
) -> Result<Option<db::LocalUser>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::verify_local_pin(&conn, user_id, &pin).map_err(|e| e.to_string())
}

// Products

#[tauri::command]
fn local_create_product(
    db: tauri::State<DbState>,
    name: String,
    price: f64,
    cost: Option<f64>,
    sku: Option<String>,
    barcode: Option<String>,
    unit: String,
    category_id: Option<i64>,
    category_name: Option<String>,
    stock_quantity: f64,
    min_stock: f64,
    vat_rate: f64,
    track_inventory: bool,
) -> Result<db::LocalProduct, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let p = db::local_create_product(
        &conn, &name, price, cost, sku.as_deref(), barcode.as_deref(),
        &unit, category_id, category_name.as_deref(),
        stock_quantity, min_stock, vat_rate, track_inventory,
    ).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "product.created", "product", Some(p.id), Some(&name),
        serde_json::json!({ "price": price, "initial_stock": stock_quantity }));
    Ok(p)
}

#[tauri::command]
fn local_update_product(
    db: tauri::State<DbState>,
    id: i64,
    name: String,
    price: f64,
    cost: Option<f64>,
    sku: Option<String>,
    barcode: Option<String>,
    unit: String,
    category_id: Option<i64>,
    category_name: Option<String>,
    min_stock: f64,
    vat_rate: f64,
    is_active: bool,
    track_inventory: bool,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_update_product_audited(
        &conn, id, &name, price, cost, sku.as_deref(), barcode.as_deref(),
        &unit, category_id, category_name.as_deref(),
        min_stock, vat_rate, is_active, track_inventory,
    ).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_delete_product(db: tauri::State<DbState>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let name = db::product_name(&conn, id);
    db::local_delete_product(&conn, id).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "product.deleted", "product", Some(id), name.as_deref(), serde_json::json!({}));
    Ok(())
}

#[tauri::command]
fn local_adjust_inventory(
    db: tauri::State<DbState>,
    product_id: i64,
    qty_change: f64,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_adjust_inventory(&conn, product_id, qty_change).map_err(|e| e.to_string())?;
    let name = db::product_name(&conn, product_id);
    db::audit_log(&conn, "stock.adjusted", "product", Some(product_id), name.as_deref(), serde_json::json!({ "change": qty_change }));
    Ok(())
}

// Categories

#[tauri::command]
fn local_get_categories(db: tauri::State<DbState>) -> Result<Vec<db::LocalCategory>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_local_categories(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_create_category(db: tauri::State<DbState>, name: String) -> Result<db::LocalCategory, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::create_local_category(&conn, &name).map_err(|e| e.to_string())
}

// Customers

#[tauri::command]
fn local_create_customer(
    db: tauri::State<DbState>,
    name: String,
    phone: Option<String>,
    email: Option<String>,
) -> Result<db::LocalCustomer, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_create_customer(&conn, &name, phone.as_deref(), email.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn local_update_customer(
    db: tauri::State<DbState>,
    id: i64,
    name: String,
    phone: Option<String>,
    email: Option<String>,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_update_customer(&conn, id, &name, phone.as_deref(), email.as_deref())
        .map_err(|e| e.to_string())
}

// Orders

#[tauri::command]
fn local_commit_order(
    db: tauri::State<DbState>,
    order: db::LocalOrder,
) -> Result<i64, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    // Decrement stock for each item
    for item in &order.items {
        db::decrement_stock(&conn, item.product_id, item.qty).map_err(|e| e.to_string())?;
    }
    db::commit_local_order(&conn, &order).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_get_orders(
    db: tauri::State<DbState>,
    limit: i64,
    offset: i64,
    from_date: Option<String>,
    to_date: Option<String>,
) -> Result<Vec<db::LocalOrder>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_local_orders(&conn, limit, offset, from_date.as_deref(), to_date.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn local_get_sales_report(
    db: tauri::State<DbState>,
    from_date: String,
    to_date: String,
) -> Result<db::LocalSalesReport, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_local_sales_report(&conn, &from_date, &to_date).map_err(|e| e.to_string())
}

// Expenses + shifts (standalone mode)

#[tauri::command]
fn local_create_expense(db: tauri::State<DbState>, category: String, amount: f64, description: Option<String>, date: String, recorded_by: Option<i64>, from_till: Option<bool>) -> Result<db::LocalExpense, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let e = db::local_create_expense(&conn, &category, amount, description.as_deref(), &date, recorded_by, from_till.unwrap_or(false)).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "expense.created", "expenditure", Some(e.id), None, serde_json::json!({ "amount": amount, "category": category, "note": description }));
    Ok(e)
}

#[tauri::command]
fn local_get_expenses(db: tauri::State<DbState>, from_date: Option<String>, to_date: Option<String>, category: Option<String>) -> Result<Vec<db::LocalExpense>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_get_expenses(&conn, from_date.as_deref(), to_date.as_deref(), category.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_update_expense(db: tauri::State<DbState>, id: i64, category: Option<String>, amount: Option<f64>, description: Option<String>, date: Option<String>, from_till: Option<bool>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_update_expense(&conn, id, category.as_deref(), amount, description.as_deref(), date.as_deref(), from_till).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "expense.updated", "expenditure", Some(id), None, serde_json::json!({ "amount": amount, "category": category, "note": description }));
    Ok(())
}

#[tauri::command]
fn local_delete_expense(db: tauri::State<DbState>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_delete_expense(&conn, id).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "expense.deleted", "expenditure", Some(id), None, serde_json::json!({}));
    Ok(())
}

#[tauri::command]
fn local_clock_in(db: tauri::State<DbState>, user_id: i64, user_name: String, clock_in: String, date: String) -> Result<db::LocalShift, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_clock_in(&conn, user_id, &user_name, &clock_in, &date).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_set_opening_float(db: tauri::State<DbState>, id: i64, amount: f64) -> Result<db::LocalShift, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let r = db::local_set_opening_float(&conn, id, amount).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "shift.float_set", "attendance", Some(id), None, serde_json::json!({ "opening_float": amount }));
    Ok(r)
}

#[tauri::command]
fn local_clock_out(db: tauri::State<DbState>, id: i64, clock_out: String, closing_cash: Option<f64>) -> Result<db::LocalShift, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let r = db::local_clock_out(&conn, id, &clock_out, closing_cash).map_err(|e| e.to_string())?;
    db::audit_log(&conn, "shift.closed", "attendance", Some(id), None, serde_json::json!({ "closing_cash": closing_cash }));
    Ok(r)
}

#[tauri::command]
fn local_get_shifts(db: tauri::State<DbState>, for_date: Option<String>) -> Result<Vec<db::LocalShift>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_get_shifts(&conn, for_date.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_return_items(db: tauri::State<DbState>, order_id: String, lines: Vec<db::LocalReturnLine>, reason: Option<String>, restock: bool, returned_by: Option<i64>) -> Result<db::LocalReturnResult, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let r = db::local_return_items(&conn, &order_id, &lines, reason.as_deref(), restock, returned_by).map_err(|e| match e {
        rusqlite::Error::InvalidParameterName(m) => m,
        other => other.to_string(),
    })?;
    db::audit_log(&conn, "order.returned", "order", None, Some(&order_id), serde_json::json!({ "reason": reason, "restocked": restock }));
    Ok(r)
}

#[tauri::command]
fn local_returned_qty(db: tauri::State<DbState>, order_id: String) -> Result<Vec<(i64, f64)>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_returned_qty(&conn, &order_id).map_err(|e| e.to_string())
}

/// Small settings kept in the same database file, so a backup carries them (standalone mode: offers)
#[tauri::command]
fn local_get_setting(db: tauri::State<DbState>, key: String) -> Result<Option<String>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::get_meta(&conn, &format!("setting:{key}")).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_set_setting(db: tauri::State<DbState>, key: String, value: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::set_meta(&conn, &format!("setting:{key}"), &value).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_update_category(db: tauri::State<DbState>, id: i64, name: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::update_local_category(&conn, id, &name).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_delete_category(db: tauri::State<DbState>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::delete_local_category(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_void_order(db: tauri::State<DbState>, order_id: String, reason: Option<String>, voided_by: Option<i64>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_void_order(&conn, &order_id, reason.as_deref(), voided_by).map_err(|e| match e {
        rusqlite::Error::InvalidParameterName(m) => m,
        other => other.to_string(),
    })?;
    db::audit_log(&conn, "order.voided", "order", None, Some(&order_id), serde_json::json!({ "reason": reason }));
    Ok(())
}

#[tauri::command]
fn local_get_audit(db: tauri::State<DbState>, action: Option<String>, user_id: Option<i64>, date_from: Option<String>, date_to: Option<String>, limit: Option<i64>) -> Result<Vec<db::LocalAuditEntry>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_get_audit(&conn, action.as_deref(), user_id, date_from.as_deref(), date_to.as_deref(), limit.unwrap_or(200).clamp(1, 500)).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_audit_event(db: tauri::State<DbState>, action: String, user_id: i64, user_name: String, details: Option<String>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let d = details.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(serde_json::json!({}));
    db::audit_event_as(&conn, &action, user_id, &user_name, d)
}

#[tauri::command]
fn local_get_voids(db: tauri::State<DbState>) -> Result<Vec<(String, Option<String>)>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_get_voids(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_set_units(db: tauri::State<DbState>, product_id: i64, units_json: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_set_units(&conn, product_id, &units_json).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_set_variants(db: tauri::State<DbState>, product_id: i64, variants_json: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_set_variants(&conn, product_id, &variants_json).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_get_credit_invoices(db: tauri::State<DbState>, customer_id: i64) -> Result<Vec<db::LocalCreditInvoice>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_credit_invoices(&conn, customer_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn local_get_credit_payments(db: tauri::State<DbState>, customer_id: i64) -> Result<Vec<db::LocalCreditPayment>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::local_credit_payments(&conn, customer_id).map_err(|e| e.to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn local_record_credit_payment(
    db: tauri::State<DbState>, customer_id: i64, amount: f64, method: String, mpesa_ref: Option<String>,
    order_id: Option<String>, notes: Option<String>, received_by: Option<i64>,
) -> Result<f64, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let left = db::local_record_credit_payment(&conn, customer_id, amount, &method, mpesa_ref.as_deref(), order_id.as_deref(), notes.as_deref(), received_by)
        .map_err(|e| match e {
            rusqlite::Error::InvalidParameterName(m) => m,
            other => other.to_string(),
        })?;
    db::audit_log(&conn, "credit.payment_received", "customer", Some(customer_id), None, serde_json::json!({ "amount": amount, "method": method }));
    Ok(left)
}

// ── Branch server commands ────────────────────────────────────────────────────

fn local_ip() -> Option<String> {
    use std::net::UdpSocket;
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    Some(socket.local_addr().ok()?.ip().to_string())
}

#[tauri::command]
async fn start_branch_server(
    db: tauri::State<'_, DbState>,
    bs: tauri::State<'_, BranchServerState>,
    port: u16,
) -> Result<(), String> {
    // Check + drop guard before any await
    {
        let guard = bs.0.lock().unwrap();
        if guard.is_some() {
            return Ok(());
        }
    }
    let db_arc = db.0.clone();
    let server = branch_server::start(db_arc, port).await?;
    *bs.0.lock().unwrap() = Some(server);
    Ok(())
}

#[tauri::command]
fn stop_branch_server(bs: tauri::State<'_, BranchServerState>) -> Result<(), String> {
    let mut guard = bs.0.lock().unwrap();
    if let Some(server) = guard.take() {
        server.abort();
    }
    Ok(())
}

#[derive(serde::Serialize)]
pub struct BranchServerStatus {
    running: bool,
    ip: String,
    port: u16,
}

#[tauri::command]
fn get_branch_server_status(bs: tauri::State<'_, BranchServerState>) -> BranchServerStatus {
    let guard = bs.0.lock().unwrap();
    match &*guard {
        Some(s) => BranchServerStatus {
            running: true,
            ip: local_ip().unwrap_or_else(|| "unknown".into()),
            port: s.port,
        },
        None => BranchServerStatus {
            running: false,
            ip: local_ip().unwrap_or_else(|| "unknown".into()),
            port: 0,
        },
    }
}

// ── Sync config (call this on login / token refresh) ─────────────────────────

#[tauri::command]
fn set_sync_config(
    cfg: tauri::State<SyncConfigState>,
    db: tauri::State<DbState>,
    base_url: String,
    token: String,
    org_slug: String,
    branch_id: Option<i64>,
    minio_public_url: String,
) {
    // Tenant isolation: if the logged-in org changed since the local DB was last
    // populated, wipe the synced mirror so the new shop never sees the previous
    // shop's products/customers/categories.
    {
        let conn = db.0.lock().unwrap();
        let prev = db::get_meta(&conn, "synced_org_slug").ok().flatten();
        if prev.as_deref() != Some(org_slug.as_str()) {
            if prev.is_some() {
                let _ = db::clear_synced_data(&conn);
            }
            let _ = db::set_meta(&conn, "synced_org_slug", &org_slug);
        }
    }
    let mut guard = cfg.0.lock().unwrap();
    *guard = Some(SyncConfig { base_url, token, org_slug, branch_id, minio_public_url });
}

#[tauri::command]
fn clear_sync_config(cfg: tauri::State<SyncConfigState>) {
    let mut guard = cfg.0.lock().unwrap();
    *guard = None;
}

// ── Manual sync commands ──────────────────────────────────────────────────────

#[tauri::command]
async fn sync_now(
    db: tauri::State<'_, DbState>,
    cfg: tauri::State<'_, SyncConfigState>,
    image_dir: tauri::State<'_, ImageDirState>,
) -> Result<SyncResult, String> {
    let config = cfg.0.lock().unwrap().clone();
    let Some(config) = config else {
        return Err("Not authenticated — call set_sync_config first".into());
    };
    Ok(sync::run_sync(&db, &config, &image_dir.0).await)
}

#[tauri::command]
async fn check_online(cfg: tauri::State<'_, SyncConfigState>) -> Result<bool, String> {
    let config = cfg.0.lock().unwrap().clone();
    let Some(config) = config else { return Ok(false) };
    Ok(sync::check_online(&config.base_url).await)
}

// ── Background sync worker ────────────────────────────────────────────────────

fn start_sync_worker(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(30));
        interval.tick().await; // skip immediate first tick

        loop {
            interval.tick().await;

            let config = {
                let state = app.state::<SyncConfigState>();
                let guard = state.0.lock().unwrap();
                guard.clone()
            };

            let Some(config) = config else { continue };

            if !sync::check_online(&config.base_url).await { continue }

            let db = app.state::<DbState>();
            let image_dir = app.state::<ImageDirState>();
            let result = sync::run_sync(&db, &config, &image_dir.0).await;

            if result.token_expired {
                // Clear the stale token so we stop hammering the server with 401s.
                // The frontend will push a fresh token via setSyncConfig once it
                // successfully refreshes (or will redirect to login if it can't).
                {
                    let state = app.state::<SyncConfigState>();
                    *state.0.lock().unwrap() = None;
                }
                log::warn!("[sync] token expired — cleared sync config, emitting sync-token-expired");
                let _ = app.emit("sync-token-expired", ());
                continue;
            }

            log::info!(
                "[sync] pushed={} failed={} products={} customers={} errors={:?}",
                result.pushed,
                result.push_failed,
                result.products_pulled,
                result.customers_pulled,
                result.errors,
            );
            let _ = app.emit("sync-complete", &result);
        }
    });
}

// ── App entry point ───────────────────────────────────────────────────────────

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_serialplugin::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(SyncConfigState(Mutex::new(None)))
        .manage(BranchServerState(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            // printing
            list_system_printers,
            print_raw_cups,
            save_text_file,
            backup_database,
            machine_id,
            auto_backup,
            restore_database,
            save_binary_file,
            open_html_preview,
            // branch server
            start_branch_server,
            stop_branch_server,
            get_branch_server_status,
            // offline db (sync mode)
            db_get_products,
            db_get_customers,
            db_create_offline_order,
            db_get_sync_status,
            // sync
            set_sync_config,
            clear_sync_config,
            sync_now,
            check_online,
            // standalone / local-mode
            local_count_users,
            local_get_users,
            local_create_user,
            local_update_user,
            local_verify_pin,
            local_create_product,
            local_update_product,
            local_delete_product,
            local_adjust_inventory,
            local_get_categories,
            local_create_category,
            local_create_customer,
            local_update_customer,
            local_commit_order,
            local_get_orders,
            local_get_sales_report,
            local_create_expense,
            local_get_expenses,
            local_update_expense,
            local_delete_expense,
            local_clock_in,
            local_set_opening_float,
            local_clock_out,
            local_get_shifts,
            local_return_items,
            local_returned_qty,
            local_get_setting,
            local_update_category,
            local_delete_category,
            local_void_order,
            local_get_audit,
            local_audit_event,
            local_get_voids,
            local_set_units,
            local_set_variants,
            local_set_setting,
        ])
        .setup(|app| {
            // Open filling the screen (the work area, so the taskbar stays visible). This also
            // fixes the window being taller than a small laptop screen. The window can still be
            // restored to a smaller size with the title bar button.
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.maximize();
            }
            // ── Init SQLite ──
            let data_dir = app.path().app_data_dir()
                .expect("failed to get app data dir");
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("fazipos.db");
            // A backup chosen under Settings is swapped in here, before the database is opened.
            let staged = data_dir.join("fazipos.restore.db");
            if staged.exists() {
                if db_path.exists() {
                    let _ = std::fs::rename(&db_path, data_dir.join("fazipos.before-restore.db"));
                }
                let _ = std::fs::remove_file(data_dir.join("fazipos.db-wal"));
                let _ = std::fs::remove_file(data_dir.join("fazipos.db-shm"));
                let _ = std::fs::rename(&staged, &db_path);
            }
            let conn = rusqlite::Connection::open(&db_path)
                .expect("failed to open SQLite database");
            db::init_db(&conn).expect("failed to initialize database schema");
            app.manage(DbState(std::sync::Arc::new(Mutex::new(conn))));

            // ── Image cache dir ──
            let image_dir = data_dir.join("images");
            std::fs::create_dir_all(&image_dir)?;
            app.manage(ImageDirState(image_dir));

            // ── Background sync worker ──
            start_sync_worker(app.handle().clone());

            // ── Tray icon ──
            let quit = MenuItem::with_id(app, "quit", "Quit Fazistore POS", true, None::<&str>)?;
            let show = MenuItem::with_id(app, "show", "Show Window", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show, &quit])?;

            let tray_builder = TrayIconBuilder::new()
                .tooltip("Fazistore POS")
                .menu(&tray_menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => app.exit(0),
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder.icon(icon.clone()).build(app)?;
            } else {
                tray_builder.build(app)?;
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
