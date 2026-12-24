mod pdf_export;

use js_sys::{Function, Reflect};
use wasm_bindgen::prelude::*;

use crate::pdf_export::{export_annotated_pdf, PdfAnnotation};

#[wasm_bindgen]
pub fn rust_export_annotated_pdf(
    pdf_bytes: &[u8],
    annotations_json: &str,
) -> Result<Vec<u8>, JsValue> {
    let annotations: Vec<PdfAnnotation> = serde_json::from_str(annotations_json)
        .map_err(|e| JsValue::from_str(&format!("JSON anotasi tidak valid: {e}")))?;
    export_annotated_pdf(pdf_bytes, &annotations)
        .map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn rust_engine_info() -> String {
    "WARannotate Rust/WASM (lopdf)".to_string()
}

fn main() {
    if let Some(window) = web_sys::window() {
        let _ = Reflect::set(
            &window,
            &JsValue::from_str("__WAR_RUST_READY"),
            &JsValue::from_bool(true),
        );
        // Expose rustExportPdf onto window for the UI
        let cb = Closure::<dyn Fn(Vec<u8>, String) -> Result<Vec<u8>, JsValue>>::new(
            |bytes: Vec<u8>, json: String| rust_export_annotated_pdf(&bytes, &json),
        );
        let func: &Function = cb.as_ref().unchecked_ref();
        let _ = Reflect::set(&window, &JsValue::from_str("rustExportAnnotatedPdf"), func);
        cb.forget();
        web_sys::console::log_1(&JsValue::from_str("WARannotate Rust WASM engine loaded"));
    }
}
