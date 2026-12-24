use lopdf::{dictionary, Document, Object, Stream};
use serde::{Deserialize, Serialize};
use std::fmt::Write as _;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
    pub p: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotation {
    pub id: String,
    pub page: usize,
    #[serde(rename = "type")]
    pub kind: String,
    pub color: String,
    pub opacity: Option<f64>,
    pub stroke_width: Option<f64>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub points: Option<Vec<Point>>,
    pub x2: Option<f64>,
    pub y2: Option<f64>,
    pub text: Option<String>,
    pub comment: Option<String>,
    pub font_size: Option<f64>,
    pub stamp_label: Option<String>,
    pub author: String,
    pub created_at: String,
    pub updated_at: String,
    pub resolved: Option<bool>,
}

fn parse_hex_rgb(hex: &str) -> (f64, f64, f64) {
    let clean = hex.trim_start_matches('#');
    if clean.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&clean[0..2], 16),
            u8::from_str_radix(&clean[2..4], 16),
            u8::from_str_radix(&clean[4..6], 16),
        ) {
            return (r as f64 / 255.0, g as f64 / 255.0, b as f64 / 255.0);
        }
    }
    (0.98, 0.80, 0.08)
}

fn escape_pdf_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            '\\' => out.push_str("\\\\"),
            c if c.is_ascii() => out.push(c),
            _ => out.push('?'),
        }
    }
    out
}

fn get_inherited_attr<'a>(
    doc: &'a Document,
    start_id: lopdf::ObjectId,
    key: &[u8],
) -> Option<&'a Object> {
    let mut cur = Some(start_id);
    let mut depth = 0;
    while let Some(id) = cur {
        if depth > 16 {
            break;
        }
        depth += 1;
        let dict = doc.get_dictionary(id).ok()?;
        if let Ok(obj) = dict.get(key) {
            return Some(obj);
        }
        cur = match dict.get(b"Parent") {
            Ok(Object::Reference(pid)) => Some(*pid),
            _ => None,
        };
    }
    None
}

fn parse_rect_box(doc: &Document, obj: &Object) -> Option<(f64, f64, f64, f64)> {
    let resolved = match obj {
        Object::Reference(id) => doc.get_object(*id).ok()?,
        other => other,
    };
    if let Object::Array(arr) = resolved {
        if arr.len() == 4 {
            let to_f = |o: &Object| -> f64 {
                match o {
                    Object::Integer(i) => *i as f64,
                    Object::Real(f) => *f as f64,
                    _ => 0.0,
                }
            };
            let a = to_f(&arr[0]);
            let b = to_f(&arr[1]);
            let c = to_f(&arr[2]);
            let d = to_f(&arr[3]);
            let x0 = a.min(c);
            let y0 = b.min(d);
            let w = (c - a).abs();
            let h = (d - b).abs();
            if w > 10.0 && h > 10.0 {
                return Some((x0, y0, w, h));
            }
        }
    }
    None
}

/// Returns (x0, y0, bw, bh, rot_deg) using CropBox (preferred, matches PDF.js) or MediaBox,
/// walking up the /Pages Parent chain as required by the PDF spec.
fn get_page_box_and_rot(doc: &Document, page_id: lopdf::ObjectId) -> (f64, f64, f64, f64, i64) {
    let box_rect = get_inherited_attr(doc, page_id, b"CropBox")
        .and_then(|o| parse_rect_box(doc, o))
        .or_else(|| {
            get_inherited_attr(doc, page_id, b"MediaBox").and_then(|o| parse_rect_box(doc, o))
        })
        .unwrap_or((0.0, 0.0, 595.28, 841.89));

    let rot = get_inherited_attr(doc, page_id, b"Rotate")
        .and_then(|o| match o {
            Object::Integer(i) => Some(*i),
            Object::Real(f) => Some(*f as i64),
            _ => None,
        })
        .unwrap_or(0);
    let norm_rot = ((rot % 360) + 360) % 360;
    (box_rect.0, box_rect.1, box_rect.2, box_rect.3, norm_rot)
}

/// Pure-Rust WASM PDF annotation flattener using `lopdf`.
pub fn export_annotated_pdf(
    original_bytes: &[u8],
    annotations: &[PdfAnnotation],
) -> Result<Vec<u8>, String> {
    if annotations.is_empty() {
        return Ok(original_bytes.to_vec());
    }

    let mut doc =
        Document::load_mem(original_bytes).map_err(|e| format!("Gagal memuat PDF (lopdf): {e}"))?;

    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });
    let gs_alpha_id = doc.add_object(dictionary! {
        "Type" => "ExtGState",
        "ca" => 0.35_f32,
        "CA" => 0.35_f32,
    });

    let pages = doc.get_pages();

    for (page_num_u32, page_id) in pages {
        let page_num = page_num_u32 as usize;
        let page_anns: Vec<&PdfAnnotation> =
            annotations.iter().filter(|a| a.page == page_num).collect();
        if page_anns.is_empty() {
            continue;
        }

        let (x0, y0, bw, bh, rot) = get_page_box_and_rot(&doc, page_id);
        let (pw, ph) = if rot == 90 || rot == 270 {
            (bh, bw)
        } else {
            (bw, bh)
        };
        let mut ops = String::from("q\n");
        match rot {
            90 => {
                let _ = writeln!(ops, "0 1 -1 0 {:.3} {:.3} cm", x0 + bw, y0);
            }
            180 => {
                let _ = writeln!(ops, "-1 0 0 -1 {:.3} {:.3} cm", x0 + bw, y0 + bh);
            }
            270 => {
                let _ = writeln!(ops, "0 -1 1 0 {:.3} {:.3} cm", x0, y0 + bh);
            }
            _ => {
                if x0.abs() > 1e-6 || y0.abs() > 1e-6 {
                    let _ = writeln!(ops, "1 0 0 1 {x0:.3} {y0:.3} cm");
                }
            }
        }

        for ann in page_anns {
            let (r, g, b) = parse_hex_rgb(&ann.color);
            let x = ann.x * pw;
            let w = ann.width * pw;
            let h = ann.height * ph;
            let y_bottom = ph - (ann.y + ann.height) * ph;
            let y_top = ph - ann.y * ph;
            let sw = ann.stroke_width.unwrap_or(2.0);

            match ann.kind.as_str() {
                "highlight" => {
                    let _ = writeln!(
                        ops,
                        "q /WAR_GS gs {r:.3} {g:.3} {b:.3} rg {x:.2} {y_bottom:.2} {w:.2} {h:.2} re f Q"
                    );
                }
                "underline" => {
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w {x:.2} {y_bottom:.2} m {:.2} {y_bottom:.2} l S Q",
                        x + w
                    );
                }
                "strikethrough" => {
                    let y_mid = y_bottom + h / 2.0;
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w {x:.2} {y_mid:.2} m {:.2} {y_mid:.2} l S Q",
                        x + w
                    );
                }
                "rect" => {
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w {x:.2} {y_bottom:.2} {w:.2} {h:.2} re S Q"
                    );
                }
                "circle" => {
                    let cx = x + w / 2.0;
                    let cy = y_bottom + h / 2.0;
                    let rx = (w / 2.0).abs();
                    let ry = (h / 2.0).abs();
                    let k = 0.5522847498;
                    let ox = rx * k;
                    let oy = ry * k;
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w \
                        {:.2} {:.2} m \
                        {:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c \
                        {:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c \
                        {:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c \
                        {:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c S Q",
                        cx - rx, cy,
                        cx - rx, cy + oy, cx - ox, cy + ry, cx, cy + ry,
                        cx + ox, cy + ry, cx + rx, cy + oy, cx + rx, cy,
                        cx + rx, cy - oy, cx + ox, cy - ry, cx, cy - ry,
                        cx - ox, cy - ry, cx - rx, cy - oy, cx - rx, cy
                    );
                }
                "arrow" => {
                    let sx = ann.x * pw;
                    let sy = ph - ann.y * ph;
                    let ex = ann.x2.unwrap_or(ann.x + ann.width) * pw;
                    let ey = ph - ann.y2.unwrap_or(ann.y + ann.height) * ph;
                    let angle = (ey - sy).atan2(ex - sx);
                    let head = 10.0 + sw;
                    let p1x = ex - head * (angle - std::f64::consts::FRAC_PI_6).cos();
                    let p1y = ey - head * (angle - std::f64::consts::FRAC_PI_6).sin();
                    let p2x = ex - head * (angle + std::f64::consts::FRAC_PI_6).cos();
                    let p2y = ey - head * (angle + std::f64::consts::FRAC_PI_6).sin();
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} RG {r:.3} {g:.3} {b:.3} rg {sw:.2} w \
                        {sx:.2} {sy:.2} m {ex:.2} {ey:.2} l S \
                        {ex:.2} {ey:.2} m {p1x:.2} {p1y:.2} l {p2x:.2} {p2y:.2} l h f Q"
                    );
                }
                "pen" => {
                    if let Some(pts) = &ann.points {
                        if pts.len() >= 2 {
                            let has_pressure = pts.iter().any(|pt| pt.p.is_some());
                            if has_pressure {
                                let _ = write!(ops, "q {r:.3} {g:.3} {b:.3} RG 1 J 1 j ");
                                for i in 1..pts.len() {
                                    let p0 = &pts[i - 1];
                                    let p1 = &pts[i];
                                    let pr = ((p0.p.unwrap_or(0.5) + p1.p.unwrap_or(0.5)) * 0.5).clamp(0.1, 1.0);
                                    let seg_w = sw * (0.35 + pr * 1.35);
                                    let _ = write!(
                                        ops,
                                        "{seg_w:.2} w {:.2} {:.2} m {:.2} {:.2} l S ",
                                        p0.x * pw,
                                        ph - p0.y * ph,
                                        p1.x * pw,
                                        ph - p1.y * ph
                                    );
                                }
                                ops.push_str("Q\n");
                            } else {
                                let _ = write!(ops, "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w 1 J 1 j ");
                                for (i, p) in pts.iter().enumerate() {
                                    let px = p.x * pw;
                                    let py = ph - p.y * ph;
                                    if i == 0 {
                                        let _ = write!(ops, "{px:.2} {py:.2} m ");
                                    } else {
                                        let _ = write!(ops, "{px:.2} {py:.2} l ");
                                    }
                                }
                                ops.push_str("S Q\n");
                            }
                        }
                    }
                }
                "polyline" | "polygon" => {
                    if let Some(pts) = &ann.points {
                        if pts.len() >= 2 {
                            let _ = write!(ops, "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w 1 J 1 j ");
                            for (i, p) in pts.iter().enumerate() {
                                let px = p.x * pw;
                                let py = ph - p.y * ph;
                                if i == 0 {
                                    let _ = write!(ops, "{px:.2} {py:.2} m ");
                                } else {
                                    let _ = write!(ops, "{px:.2} {py:.2} l ");
                                }
                            }
                            if ann.kind == "polygon" {
                                ops.push_str("h ");
                            }
                            ops.push_str("S Q\n");
                        }
                    }
                }
                "arc" => {
                    if let Some(pts) = &ann.points {
                        if pts.len() >= 3 {
                            let (ax, ay) = (pts[0].x * pw, ph - pts[0].y * ph);
                            let (bx, by) = (pts[1].x * pw, ph - pts[1].y * ph);
                            let (cx_p, cy_p) = (pts[2].x * pw, ph - pts[2].y * ph);
                            let d = 2.0 * (ax * (by - cy_p) + bx * (cy_p - ay) + cx_p * (ay - by));
                            let _ = write!(ops, "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w 1 J 1 j ");
                            if d.abs() < 1e-6 {
                                let _ = write!(ops, "{ax:.2} {ay:.2} m {cx_p:.2} {cy_p:.2} l S Q\n");
                            } else {
                                let a2 = ax * ax + ay * ay;
                                let b2 = bx * bx + by * by;
                                let c2 = cx_p * cx_p + cy_p * cy_p;
                                let cx = (a2 * (by - cy_p) + b2 * (cy_p - ay) + c2 * (ay - by)) / d;
                                let cy = (a2 * (cx_p - bx) + b2 * (ax - cx_p) + c2 * (bx - ax)) / d;
                                let rad = (ax - cx).hypot(ay - cy);
                                let a0 = (ay - cy).atan2(ax - cx);
                                let am = (by - cy).atan2(bx - cx);
                                let a1 = (cy_p - cy).atan2(cx_p - cx);
                                let tau = std::f64::consts::TAU;
                                let norm = |mut v: f64| {
                                    v %= tau;
                                    if v < 0.0 { v += tau; }
                                    v
                                };
                                let dm = norm(am - a0);
                                let d1 = norm(a1 - a0);
                                let sweep = if dm <= d1 { d1 } else { d1 - tau };
                                let steps = 28usize;
                                for i in 0..=steps {
                                    let ang = a0 + sweep * (i as f64 / steps as f64);
                                    let px = cx + rad * ang.cos();
                                    let py = cy + rad * ang.sin();
                                    if i == 0 {
                                        let _ = write!(ops, "{px:.2} {py:.2} m ");
                                    } else {
                                        let _ = write!(ops, "{px:.2} {py:.2} l ");
                                    }
                                }
                                ops.push_str("S Q\n");
                            }
                        }
                    }
                }
                "freecloud" => {
                    if let Some(pts) = &ann.points {
                        if pts.len() >= 2 {
                            let mut sampled: Vec<(f64, f64)> = Vec::new();
                            let min_step = 18.0_f64;
                            for p in pts {
                                let px = p.x * pw;
                                let py = ph - p.y * ph;
                                if let Some(&(lx, ly)) = sampled.last() {
                                    if ((px - lx).powi(2) + (py - ly).powi(2)).sqrt() >= min_step {
                                        sampled.push((px, py));
                                    }
                                } else {
                                    sampled.push((px, py));
                                }
                            }
                            if let Some(last_p) = pts.last() {
                                let px = last_p.x * pw;
                                let py = ph - last_p.y * ph;
                                if let Some(&(lx, ly)) = sampled.last() {
                                    if ((px - lx).powi(2) + (py - ly).powi(2)).sqrt() > 4.0 {
                                        sampled.push((px, py));
                                    }
                                }
                            }
                            if sampled.len() >= 2 {
                                let _ = write!(ops, "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w 1 J 1 j ");
                                let _ = write!(ops, "{:.2} {:.2} m ", sampled[0].0, sampled[0].1);
                                for i in 0..sampled.len() - 1 {
                                    let (x1, y1) = sampled[i];
                                    let (x2, y2) = sampled[i + 1];
                                    let dx = x2 - x1;
                                    let dy = y2 - y1;
                                    let len = (dx * dx + dy * dy).sqrt().max(1.0);
                                    let nx = -dy / len;
                                    let ny = dx / len;
                                    let bulge = (len * 0.45).clamp(5.0, 14.0);
                                    let cx = (x1 + x2) * 0.5 + nx * bulge;
                                    let cy = (y1 + y2) * 0.5 + ny * bulge;
                                    let c1x = x1 + (cx - x1) * 0.66;
                                    let c1y = y1 + (cy - y1) * 0.66;
                                    let c2x = x2 + (cx - x2) * 0.66;
                                    let c2y = y2 + (cy - y2) * 0.66;
                                    let _ = write!(ops, "{c1x:.2} {c1y:.2} {c2x:.2} {c2y:.2} {x2:.2} {y2:.2} c ");
                                }
                                ops.push_str("S Q\n");
                            }
                        }
                    }
                }
                "text" => {
                    let fs = ann.font_size.unwrap_or(13.0);
                    let txt = ann.text.as_deref().unwrap_or("");
                    for (idx, line) in txt.lines().enumerate() {
                        let ly = y_top - fs - (idx as f64) * fs * 1.25;
                        let escaped = escape_pdf_text(line);
                        let _ = writeln!(
                            ops,
                            "q {r:.3} {g:.3} {b:.3} rg BT /WAR_F1 {fs:.1} Tf {x:.2} {ly:.2} Td ({escaped}) Tj ET Q"
                        );
                    }
                }
                "stamp" => {
                    let label = ann.stamp_label.as_deref().unwrap_or("APPROVED");
                    let bw = (label.len() as f64 * 9.5 + 20.0).max(95.0);
                    let bh = 26.0;
                    let by = y_top - bh;
                    let ty = y_top - 17.0;
                    let tx = x + 10.0;
                    let escaped = escape_pdf_text(label);
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} RG 2 w {x:.2} {by:.2} {bw:.2} {bh:.2} re S \
                        {r:.3} {g:.3} {b:.3} rg BT /WAR_F1 11 Tf {tx:.2} {ty:.2} Td ({escaped}) Tj ET Q"
                    );
                }
                "note" => {
                    let note_txt = ann.text.as_deref().unwrap_or("");
                    let ny = y_top - 12.0;
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} rg 0.1 0.1 0.1 RG 1 w {x:.2} {ny:.2} 14 14 re B Q"
                    );
                    if !note_txt.is_empty() {
                        let short: String = note_txt.chars().take(60).collect();
                        let escaped = escape_pdf_text(&format!("[Note] {short}"));
                        let _ = writeln!(
                            ops,
                            "q 0.1 0.1 0.15 rg BT /WAR_F1 9 Tf {:.2} {:.2} Td ({escaped}) Tj ET Q",
                            x + 18.0,
                            ny + 3.0
                        );
                    }
                }
                "cloud" => {
                    let arcs_x = ((w / 18.0).round() as usize).max(2);
                    let arcs_y = ((h / 18.0).round() as usize).max(2);
                    let dx = w / arcs_x as f64;
                    let dy = h / arcs_y as f64;
                    let bulge_x = (dx * 0.45).min(12.0);
                    let bulge_y = (dy * 0.45).min(12.0);
                    let _ = write!(ops, "q {r:.3} {g:.3} {b:.3} RG {sw:.2} w {x:.2} {y_top:.2} m ");
                    // Top edge (left -> right)
                    for i in 0..arcs_x {
                        let x0 = x + i as f64 * dx;
                        let x1 = x0 + dx;
                        let _ = write!(ops, "{:.2} {:.2} {:.2} {:.2} {x1:.2} {y_top:.2} c ", x0 + dx * 0.25, y_top + bulge_x, x0 + dx * 0.75, y_top + bulge_x);
                    }
                    // Right edge (top -> bottom)
                    for i in 0..arcs_y {
                        let y0 = y_top - i as f64 * dy;
                        let y1 = y0 - dy;
                        let _ = write!(ops, "{:.2} {:.2} {:.2} {:.2} {:.2} {y1:.2} c ", x + w + bulge_y, y0 - dy * 0.25, x + w + bulge_y, y0 - dy * 0.75, x + w);
                    }
                    // Bottom edge (right -> left)
                    for i in 0..arcs_x {
                        let x0 = x + w - i as f64 * dx;
                        let x1 = x0 - dx;
                        let _ = write!(ops, "{:.2} {:.2} {:.2} {:.2} {x1:.2} {y_bottom:.2} c ", x0 - dx * 0.25, y_bottom - bulge_x, x0 - dx * 0.75, y_bottom - bulge_x);
                    }
                    // Left edge (bottom -> top)
                    for i in 0..arcs_y {
                        let y0 = y_bottom + i as f64 * dy;
                        let y1 = y0 + dy;
                        let _ = write!(ops, "{:.2} {:.2} {:.2} {:.2} {x:.2} {y1:.2} c ", x - bulge_y, y0 + dy * 0.25, x - bulge_y, y0 + dy * 0.75);
                    }
                    ops.push_str("S Q\n");
                }
                "callout" => {
                    let sx = ann.x * pw;
                    let sy = ph - ann.y * ph;
                    let bx = ann.x2.unwrap_or(ann.x + 0.12) * pw;
                    let by = ph - ann.y2.unwrap_or(ann.y - 0.08) * ph;
                    let txt = ann.text.as_deref().unwrap_or("Callout");
                    let box_w = (txt.len() as f64 * 6.5 + 18.0).max(75.0);
                    let box_h = 22.0;
                    let angle = (sy - by).atan2(sx - bx);
                    let head = 9.0;
                    let p1x = sx - head * (angle - std::f64::consts::FRAC_PI_6).cos();
                    let p1y = sy - head * (angle - std::f64::consts::FRAC_PI_6).sin();
                    let p2x = sx - head * (angle + std::f64::consts::FRAC_PI_6).cos();
                    let p2y = sy - head * (angle + std::f64::consts::FRAC_PI_6).sin();
                    let escaped = escape_pdf_text(txt);
                    let _ = writeln!(
                        ops,
                        "q {r:.3} {g:.3} {b:.3} RG {r:.3} {g:.3} {b:.3} rg {sw:.2} w \
                        {bx:.2} {by:.2} m {sx:.2} {sy:.2} l S \
                        {sx:.2} {sy:.2} m {p1x:.2} {p1y:.2} l {p2x:.2} {p2y:.2} l h f \
                        0.06 0.09 0.16 rg {bx:.2} {:.2} {box_w:.2} {box_h:.2} re B \
                        {r:.3} {g:.3} {b:.3} rg BT /WAR_F1 10 Tf {:.2} {:.2} Td ({escaped}) Tj ET Q",
                        by - box_h * 0.5,
                        bx + 8.0,
                        by - 3.0
                    );
                }
                _ => {}
            }
        }

        ops.push_str("Q\n");

        let inherited_res = get_inherited_attr(&doc, page_id, b"Resources").cloned();
        if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
            if !page_dict.has(b"Resources") {
                page_dict.set(
                    "Resources",
                    inherited_res.unwrap_or_else(|| Object::Dictionary(dictionary! {})),
                );
            }
        }
        let res_obj_id = {
            let page_dict = doc.get_dictionary(page_id).map_err(|e| e.to_string())?;
            match page_dict.get(b"Resources") {
                Ok(Object::Reference(id)) => Some(*id),
                _ => None,
            }
        };

        if let Some(rid) = res_obj_id {
            if let Ok(res_dict) = doc.get_dictionary_mut(rid) {
                if !res_dict.has(b"Font") {
                    res_dict.set("Font", dictionary! {});
                }
                if let Ok(Object::Dictionary(fonts)) = res_dict.get_mut(b"Font") {
                    fonts.set("WAR_F1", Object::Reference(font_id));
                }
                if !res_dict.has(b"ExtGState") {
                    res_dict.set("ExtGState", dictionary! {});
                }
                if let Ok(Object::Dictionary(gs)) = res_dict.get_mut(b"ExtGState") {
                    gs.set("WAR_GS", Object::Reference(gs_alpha_id));
                }
            }
        } else if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
            if !page_dict.has(b"Resources") {
                page_dict.set("Resources", dictionary! {});
            }
            if let Ok(Object::Dictionary(res_dict)) = page_dict.get_mut(b"Resources") {
                if !res_dict.has(b"Font") {
                    res_dict.set("Font", dictionary! {});
                }
                if let Ok(Object::Dictionary(fonts)) = res_dict.get_mut(b"Font") {
                    fonts.set("WAR_F1", Object::Reference(font_id));
                }
                if !res_dict.has(b"ExtGState") {
                    res_dict.set("ExtGState", dictionary! {});
                }
                if let Ok(Object::Dictionary(gs)) = res_dict.get_mut(b"ExtGState") {
                    gs.set("WAR_GS", Object::Reference(gs_alpha_id));
                }
            }
        }

        // Wrap existing page Contents in q ... Q so any leftover CTM (cm) from CAD/PDF generators
        // cannot shift or scale our appended annotation stream.
        let q_prefix_id = doc.add_object(Stream::new(dictionary! {}, b"q\n".to_vec()));
        let q_suffix_id = doc.add_object(Stream::new(dictionary! {}, b"\nQ\n".to_vec()));
        let stream_id = doc.add_object(Stream::new(dictionary! {}, ops.into_bytes()));
        let existing_contents = {
            let page_dict = doc.get_dictionary(page_id).map_err(|e| e.to_string())?;
            page_dict.get(b"Contents").ok().cloned()
        };

        if let Ok(page_dict) = doc.get_dictionary_mut(page_id) {
            match existing_contents {
                Some(Object::Array(arr)) => {
                    let mut wrapped = Vec::with_capacity(arr.len() + 3);
                    wrapped.push(Object::Reference(q_prefix_id));
                    wrapped.extend(arr);
                    wrapped.push(Object::Reference(q_suffix_id));
                    wrapped.push(Object::Reference(stream_id));
                    page_dict.set("Contents", Object::Array(wrapped));
                }
                Some(Object::Reference(old_id)) => {
                    page_dict.set(
                        "Contents",
                        Object::Array(vec![
                            Object::Reference(q_prefix_id),
                            Object::Reference(old_id),
                            Object::Reference(q_suffix_id),
                            Object::Reference(stream_id),
                        ]),
                    );
                }
                _ => {
                    page_dict.set("Contents", Object::Reference(stream_id));
                }
            }
        }
    }

    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| format!("Gagal menyimpan PDF (lopdf): {e}"))?;
    Ok(out)
}
