//! CPU geometry kernels and a SIMD Mandelbrot tile fallback.
//! Geometry stays in f64 and rounds to f32 on store so the vertex buffers match
//! the JavaScript generators. SIMD is used for the escape-time tile kernel.

use std::alloc::{alloc as sys_alloc, Layout};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = Math, js_name = sqrt)]
    fn js_sqrt(value: f64) -> f64;
    #[wasm_bindgen(js_namespace = Math, js_name = sin)]
    fn js_sin(value: f64) -> f64;
    #[wasm_bindgen(js_namespace = Math, js_name = cos)]
    fn js_cos(value: f64) -> f64;
}

const PI: f64 = 3.141592653589793;
const SQRT2: f64 = 1.4142135623730951;

#[wasm_bindgen]
pub fn generate_polyline(kind: u32, iterations: u32, angle_deg: f64) -> Vec<f32> {
    match kind {
        0 => koch(iterations),
        1 => cesaro(iterations, angle_deg),
        2 => minkowski(iterations),
        3 => quadratic_koch(iterations),
        4 => heighway(iterations),
        5 => twindragon(iterations),
        6 => terdragon(iterations),
        7 => levy(iterations),
        8 => binary_dragon(iterations),
        9 => folded_paper(iterations),
        10 => hilbert(iterations),
        11 => peano(iterations),
        12 => gosper(iterations),
        13 => moore(iterations),
        14 => lsystem_tree(iterations, angle_deg, true),
        15 => lsystem_tree(iterations, angle_deg, false),
        _ => Vec::new(),
    }
}

/// Allocate `size` bytes in wasm memory. The pointer is passed back to JS.
#[no_mangle]
pub unsafe extern "C" fn alloc(size: u32) -> *mut u8 {
    let layout = Layout::from_size_align(size as usize, 8).unwrap_or(Layout::from_size_align_unchecked(8, 8));
    sys_alloc(layout)
}

/// Escape-time tile returned as a JavaScript float array.
#[wasm_bindgen(js_name = compute_tile_buffer)]
pub fn compute_tile_buffer(
    width: u32,
    height: u32,
    x_offset: f32,
    y_offset: f32,
    zoom: f32,
    offset_x: f32,
    offset_y: f32,
    x_scale: f32,
    y_scale: f32,
    iterations: u32,
) -> Vec<f32> {
    let mut data = vec![0.0f32; (width as usize).saturating_mul(height as usize)];
    unsafe {
        compute_tile(
            data.as_mut_ptr(),
            width,
            height,
            x_offset,
            y_offset,
            zoom,
            offset_x,
            offset_y,
            x_scale,
            y_scale,
            iterations,
        );
    }
    data
}

/// Escape-time tile. Four adjacent pixels share one SIMD step when the width allows it.
#[no_mangle]
pub unsafe extern "C" fn compute_tile(
    buffer_ptr: *mut f32,
    width: u32,
    height: u32,
    x_offset: f32,
    y_offset: f32,
    zoom: f32,
    offset_x: f32,
    offset_y: f32,
    x_scale: f32,
    y_scale: f32,
    iterations: u32,
) {
    compute_tile_simd(
        buffer_ptr, width, height, x_offset, y_offset, zoom, offset_x, offset_y, x_scale, y_scale,
        iterations,
    );
}

#[target_feature(enable = "simd128")]
unsafe fn compute_tile_simd(
    buffer_ptr: *mut f32,
    width: u32,
    height: u32,
    x_offset: f32,
    y_offset: f32,
    zoom: f32,
    offset_x: f32,
    offset_y: f32,
    x_scale: f32,
    y_scale: f32,
    iterations: u32,
) {
    use core::arch::wasm32::*;

    let width_i = width as i32;
    let height_i = height as i32;
    if width_i <= 0 || height_i <= 0 {
        return;
    }
    let aspect = width as f32 / height as f32;
    let scale = 4.0 / if zoom == 0.0 { 1.0 } else { zoom };
    let scale_x = scale * aspect * x_scale;
    let scale_y = scale * y_scale;
    let max_iter = iterations.max(1);
    let out = std::slice::from_raw_parts_mut(buffer_ptr, (width_i * height_i) as usize);

    for py in 0..height_i {
        let cy = ((y_offset + py as f32) / height as f32 - 0.5) * scale_y + offset_y;
        let mut px = 0i32;
        while px + 4 <= width_i {
            let cx = f32x4(
                ((x_offset + px as f32) / width as f32 - 0.5) * scale_x + offset_x,
                ((x_offset + (px + 1) as f32) / width as f32 - 0.5) * scale_x + offset_x,
                ((x_offset + (px + 2) as f32) / width as f32 - 0.5) * scale_x + offset_x,
                ((x_offset + (px + 3) as f32) / width as f32 - 0.5) * scale_x + offset_x,
            );
            let cy4 = f32x4_splat(cy);
            let mut zx = f32x4_splat(0.0);
            let mut zy = f32x4_splat(0.0);
            let mut iter = u32x4_splat(0);
            let mut n = 0u32;
            while n < max_iter {
                let zx2 = f32x4_mul(zx, zx);
                let zy2 = f32x4_mul(zy, zy);
                let mag = f32x4_add(zx2, zy2);
                let escaped = f32x4_gt(mag, f32x4_splat(4.0));
                if u32x4_all_true(escaped) {
                    break;
                }
                let two_xy = f32x4_mul(f32x4_splat(2.0), f32x4_mul(zx, zy));
                let next_x = f32x4_add(f32x4_sub(zx2, zy2), cx);
                let next_y = f32x4_add(two_xy, cy4);
                let keep = v128_not(escaped);
                zx = v128_bitselect(next_x, zx, keep);
                zy = v128_bitselect(next_y, zy, keep);
                let add = v128_bitselect(u32x4_splat(1), u32x4_splat(0), keep);
                iter = u32x4_add(iter, add);
                n += 1;
            }
            let base = (py * width_i + px) as usize;
            let inv = 1.0 / max_iter as f32;
            out[base] = u32x4_extract_lane::<0>(iter) as f32 * inv;
            out[base + 1] = u32x4_extract_lane::<1>(iter) as f32 * inv;
            out[base + 2] = u32x4_extract_lane::<2>(iter) as f32 * inv;
            out[base + 3] = u32x4_extract_lane::<3>(iter) as f32 * inv;
            let _ = cx;
            px += 4;
        }
        while px < width_i {
            let cx = ((x_offset + px as f32) / width as f32 - 0.5) * scale_x + offset_x;
            out[(py * width_i + px) as usize] = mandelbrot_scalar(cx, cy, max_iter);
            px += 1;
        }
    }
}

fn mandelbrot_scalar(cx: f32, cy: f32, max_iter: u32) -> f32 {
    let mut x = 0.0f32;
    let mut y = 0.0f32;
    let mut n = 0u32;
    while n < max_iter {
        let x2 = x * x;
        let y2 = y * y;
        if x2 + y2 > 4.0 {
            break;
        }
        let next_y = 2.0 * x * y + cy;
        x = x2 - y2 + cx;
        y = next_y;
        n += 1;
    }
    n as f32 / max_iter as f32
}

fn f32_round(value: f64) -> f64 {
    value as f32 as f64
}

fn push_f32(out: &mut Vec<f32>, x: f64, y: f64) {
    out.push(x as f32);
    out.push(y as f32);
}

fn scale_fit(vertices: &[f64], fit: f64) -> Vec<f32> {
    if vertices.is_empty() {
        return Vec::new();
    }
    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    let mut i = 0;
    while i + 1 < vertices.len() {
        min_x = min_x.min(vertices[i]);
        max_x = max_x.max(vertices[i]);
        min_y = min_y.min(vertices[i + 1]);
        max_y = max_y.max(vertices[i + 1]);
        i += 2;
    }
    let center_x = (min_x + max_x) / 2.0;
    let center_y = (min_y + max_y) / 2.0;
    let max_size = (max_x - min_x).max(max_y - min_y);
    let scale = if max_size > 0.0 { fit / max_size } else { 1.0 };
    let mut out = Vec::with_capacity(vertices.len());
    let mut j = 0;
    while j + 1 < vertices.len() {
        push_f32(
            &mut out,
            (vertices[j] - center_x) * scale,
            (vertices[j + 1] - center_y) * scale,
        );
        j += 2;
    }
    out
}

fn koch(iterations: u32) -> Vec<f32> {
    let h = 0.75;
    let w = h * (js_sqrt(3.0) / 2.0);
    let sqrt3_over_2 = js_sqrt(3.0) / 2.0;
    let one_third = 1.0 / 3.0;
    let two_thirds = 2.0 / 3.0;
    let mut vertices = vec![0.0, h * two_thirds, -w, -h * one_third, w, -h * one_third];
    let mut vertex_count = 3usize;
    for _ in 0..iterations {
        let new_count = vertex_count * 4;
        let mut next = Vec::with_capacity(new_count * 2);
        for j in 0..vertex_count {
            let a = j * 2;
            let b = ((j + 1) % vertex_count) * 2;
            let ax = vertices[a];
            let ay = vertices[a + 1];
            let bx = vertices[b];
            let by = vertices[b + 1];
            let dx = bx - ax;
            let dy = by - ay;
            let p1x = ax + dx * one_third;
            let p1y = ay + dy * one_third;
            let v_dx = dx * one_third;
            let v_dy = dy * one_third;
            next.push(f32_round(ax));
            next.push(f32_round(ay));
            next.push(f32_round(p1x));
            next.push(f32_round(p1y));
            next.push(f32_round(p1x + v_dx * 0.5 - v_dy * sqrt3_over_2));
            next.push(f32_round(p1y + v_dx * sqrt3_over_2 + v_dy * 0.5));
            next.push(f32_round(ax + dx * two_thirds));
            next.push(f32_round(ay + dy * two_thirds));
        }
        vertices = next;
        vertex_count = new_count;
    }
    scale_fit(&vertices, 1.5)
}

fn flatten_pairs(points: &[[f64; 2]]) -> Vec<f32> {
    let mut out = Vec::with_capacity(points.len() * 2);
    for point in points {
        push_f32(&mut out, point[0], point[1]);
    }
    out
}

fn cesaro(iterations: u32, angle_deg: f64) -> Vec<f32> {
    let mut vertices = vec![
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
        [-0.5, -0.5],
    ];
    let angle = angle_deg * PI / 180.0;
    for _ in 0..iterations {
        let mut next = Vec::new();
        for i in 0..vertices.len().saturating_sub(1) {
            let p1 = vertices[i];
            let p2 = vertices[i + 1];
            let dx = p2[0] - p1[0];
            let dy = p2[1] - p1[1];
            let len = js_sqrt(dx * dx + dy * dy);
            let ux = dx / len;
            let uy = dy / len;
            let segment_len = len / 4.0;
            let pt2 = [p1[0] + ux * segment_len, p1[1] + uy * segment_len];
            let dir1x = ux * js_cos(angle) - uy * js_sin(angle);
            let dir1y = ux * js_sin(angle) + uy * js_cos(angle);
            let pt3 = [pt2[0] + dir1x * segment_len, pt2[1] + dir1y * segment_len];
            let dir2x = ux * js_cos(-angle) - uy * js_sin(-angle);
            let dir2y = ux * js_sin(-angle) + uy * js_cos(-angle);
            let pt4 = [pt3[0] + dir2x * segment_len, pt3[1] + dir2y * segment_len];
            let points = [p1, pt2, pt3, pt4, p2];
            for point in points.iter().take(4) {
                next.push(*point);
            }
        }
        if !next.is_empty() {
            next.push(next[0]);
        }
        vertices = next;
    }
    flatten_pairs(&vertices)
}

fn minkowski(iterations: u32) -> Vec<f32> {
    let mut vertices = vec![
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
        [-0.5, -0.5],
    ];
    for _ in 0..iterations {
        let mut next = Vec::new();
        for i in 0..vertices.len().saturating_sub(1) {
            let p1 = vertices[i];
            let p2 = vertices[i + 1];
            let dx = p2[0] - p1[0];
            let dy = p2[1] - p1[1];
            let len = js_sqrt(dx * dx + dy * dy);
            let ux = dx / len;
            let uy = dy / len;
            let px = -uy;
            let py = ux;
            let segment_len = len / 4.0;
            let points = [
                p1,
                [p1[0] + ux * segment_len, p1[1] + uy * segment_len],
                [
                    p1[0] + ux * segment_len + px * segment_len,
                    p1[1] + uy * segment_len + py * segment_len,
                ],
                [
                    p1[0] + ux * 3.0 * segment_len + px * segment_len,
                    p1[1] + uy * 3.0 * segment_len + py * segment_len,
                ],
                [p1[0] + ux * 3.0 * segment_len, p1[1] + uy * 3.0 * segment_len],
                p2,
            ];
            for point in points.iter().take(5) {
                next.push(*point);
            }
        }
        if !next.is_empty() {
            next.push(next[0]);
        }
        vertices = next;
    }
    flatten_pairs(&vertices)
}

fn quadratic_koch(iterations: u32) -> Vec<f32> {
    let mut vertices = vec![
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
        [-0.5, -0.5],
    ];
    for _ in 0..iterations {
        let mut next = Vec::new();
        for i in 0..vertices.len().saturating_sub(1) {
            let p1 = vertices[i];
            let p2 = vertices[i + 1];
            let dx = p2[0] - p1[0];
            let dy = p2[1] - p1[1];
            let len = js_sqrt(dx * dx + dy * dy);
            let ux = dx / len;
            let uy = dy / len;
            let px = -uy;
            let py = ux;
            let s = len / 4.0;
            let points = [
                p1,
                [p1[0] + ux * s, p1[1] + uy * s],
                [p1[0] + ux * s + px * s, p1[1] + uy * s + py * s],
                [p1[0] + ux * 2.0 * s + px * s, p1[1] + uy * 2.0 * s + py * s],
                [p1[0] + ux * 2.0 * s + px * 2.0 * s, p1[1] + uy * 2.0 * s + py * 2.0 * s],
                [p1[0] + ux * 3.0 * s + px * 2.0 * s, p1[1] + uy * 3.0 * s + py * 2.0 * s],
                [p1[0] + ux * 3.0 * s + px * s, p1[1] + uy * 3.0 * s + py * s],
                [p1[0] + ux * 4.0 * s + px * s, p1[1] + uy * 4.0 * s + py * s],
            ];
            for point in points.iter().take(7) {
                next.push(*point);
            }
        }
        if !next.is_empty() {
            next.push(next[0]);
        }
        vertices = next;
    }
    flatten_pairs(&vertices)
}

fn dragon_sequence(iterations: u32, start_with_turn: bool) -> Vec<i8> {
    let mut sequence = if start_with_turn { vec![1i8] } else { Vec::new() };
    for _ in 0..iterations {
        let mut next = sequence.clone();
        next.push(1);
        for value in sequence.iter().rev() {
            next.push(-value);
        }
        sequence = next;
    }
    sequence
}

fn step_length(iterations: u32) -> f64 {
    let mut power = 1.0;
    for _ in 0..iterations {
        power *= SQRT2;
    }
    1.0 / power
}

fn dragon_path(sequence: &[i8], start_x: f64, start_y: f64, start_angle: f64, step: f64) -> Vec<f64> {
    let mut x = start_x;
    let mut y = start_y;
    let mut angle = start_angle;
    let mut vertices = vec![x, y];
    for turn in sequence {
        x += js_cos(angle) * step;
        y += js_sin(angle) * step;
        vertices.push(x);
        vertices.push(y);
        angle += (*turn as f64) * PI / 2.0;
    }
    vertices
}

fn heighway(iterations: u32) -> Vec<f32> {
    let sequence = dragon_sequence(iterations, true);
    let path = dragon_path(&sequence, -0.5, 0.0, 0.0, step_length(iterations));
    path.iter().map(|value| *value as f32).collect()
}

fn folded_paper(iterations: u32) -> Vec<f32> {
    let sequence = dragon_sequence(iterations, false);
    let path = dragon_path(&sequence, -0.5, 0.0, 0.0, step_length(iterations));
    path.iter().map(|value| *value as f32).collect()
}

fn twindragon(iterations: u32) -> Vec<f32> {
    let sequence = dragon_sequence(iterations, true);
    let step = step_length(iterations);
    let mut path = dragon_path(&sequence, 0.0, 0.0, 0.0, step);
    path.extend(dragon_path(&sequence, step, 0.0, PI * 3.0 / 4.0, step));
    path.iter().map(|value| *value as f32).collect()
}

fn terdragon(iterations: u32) -> Vec<f32> {
    let sequence = dragon_sequence(iterations, true);
    let step = step_length(iterations);
    let mut path = dragon_path(&sequence, 0.0, 0.0, 0.0, step);
    path.extend(dragon_path(&sequence, 0.0, 0.0, 2.0 * PI / 3.0, step));
    path.extend(dragon_path(&sequence, 0.0, 0.0, 4.0 * PI / 3.0, step));
    path.iter().map(|value| *value as f32).collect()
}

fn binary_dragon(iterations: u32) -> Vec<f32> {
    let steps = 1u32 << iterations.min(20);
    let step = step_length(iterations);
    let mut x = -0.5;
    let mut y = 0.0;
    let mut angle = 0.0;
    let mut vertices = vec![x, y];
    for n in 0..steps {
        let mut ones = 0u32;
        let mut temp = n;
        while temp > 0 {
            if temp & 1 == 1 {
                ones += 1;
            }
            temp >>= 1;
        }
        let turn = if ones % 2 == 1 { 1.0 } else { -1.0 };
        x += js_cos(angle) * step;
        y += js_sin(angle) * step;
        vertices.push(x);
        vertices.push(y);
        angle += turn * PI / 2.0;
    }
    vertices.iter().map(|value| *value as f32).collect()
}

fn levy(iterations: u32) -> Vec<f32> {
    let mut vertices = vec![-0.5, 0.0];
    fn walk(vertices: &mut Vec<f64>, x1: f64, y1: f64, x2: f64, y2: f64, depth: u32, iterations: u32, turn: f64) {
        if depth >= iterations {
            if depth == iterations {
                vertices.push(x2);
                vertices.push(y2);
            }
            return;
        }
        let mid_x = (x1 + x2) / 2.0;
        let mid_y = (y1 + y2) / 2.0;
        let dx = x2 - x1;
        let dy = y2 - y1;
        let perp_x = -dy;
        let perp_y = dx;
        let perp_length = js_sqrt(perp_x * perp_x + perp_y * perp_y);
        let sqrt2_2 = 0.7071067811865476;
        let offset = (js_sqrt(dx * dx + dy * dy) / 2.0) * sqrt2_2;
        let normalized_x = if perp_length > 0.0 { (perp_x / perp_length) * offset } else { 0.0 };
        let normalized_y = if perp_length > 0.0 { (perp_y / perp_length) * offset } else { 0.0 };
        let corner_x = mid_x + normalized_x * turn;
        let corner_y = mid_y + normalized_y * turn;
        walk(vertices, x1, y1, corner_x, corner_y, depth + 1, iterations, turn);
        walk(vertices, corner_x, corner_y, x2, y2, depth + 1, iterations, -turn);
    }
    walk(&mut vertices, -0.5, 0.0, 0.5, 0.0, 0, iterations, 1.0);
    scale_fit(&vertices, 2.0)
}

fn hilbert(iterations: u32) -> Vec<f32> {
    let mut vertices = vec![-0.5, -0.5];
    fn walk(vertices: &mut Vec<f64>, x1: f64, y1: f64, x2: f64, y2: f64, depth: u32, iterations: u32, rot: u32) {
        if depth >= iterations {
            vertices.push(x2);
            vertices.push(y2);
            return;
        }
        let half_w = (x2 - x1) / 2.0;
        let half_h = (y2 - y1) / 2.0;
        let squares = [
            [x1, y1, x1 + half_w, y1 + half_h],
            [x1, y1 + half_h, x1 + half_w, y1 + half_h * 2.0],
            [x1 + half_w, y1 + half_h, x1 + half_w * 2.0, y1 + half_h * 2.0],
            [x1 + half_w, y1, x1 + half_w * 2.0, y1 + half_h],
        ];
        let (pattern, rotations): ([usize; 4], [u32; 4]) = match rot {
            1 => ([3, 0, 1, 2], [0, 1, 1, 2]),
            2 => ([2, 3, 0, 1], [3, 2, 2, 1]),
            3 => ([1, 2, 3, 0], [2, 3, 3, 0]),
            _ => ([0, 1, 2, 3], [1, 0, 0, 3]),
        };
        for i in 0..4 {
            let square = squares[pattern[i]];
            walk(vertices, square[0], square[1], square[2], square[3], depth + 1, iterations, rotations[i]);
        }
    }
    walk(&mut vertices, -0.5, -0.5, 0.5, 0.5, 0, iterations, 0);
    vertices.iter().map(|value| *value as f32).collect()
}

fn peano(iterations: u32) -> Vec<f32> {
    let mut vertices = vec![-0.5, -0.5];
    fn walk(
        vertices: &mut Vec<f64>,
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        depth: u32,
        iterations: u32,
        direction: i32,
    ) {
        if depth >= iterations {
            vertices.push(x2);
            vertices.push(y2);
            return;
        }
        let third_w = (x2 - x1) / 3.0;
        let third_h = (y2 - y1) / 3.0;
        let squares = [
            [x1, y1, x1 + third_w, y1 + third_h],
            [x1 + third_w, y1, x1 + third_w * 2.0, y1 + third_h],
            [x1 + third_w * 2.0, y1, x1 + third_w * 3.0, y1 + third_h],
            [x1, y1 + third_h, x1 + third_w, y1 + third_h * 2.0],
            [x1 + third_w, y1 + third_h, x1 + third_w * 2.0, y1 + third_h * 2.0],
            [x1 + third_w * 2.0, y1 + third_h, x1 + third_w * 3.0, y1 + third_h * 2.0],
            [x1, y1 + third_h * 2.0, x1 + third_w, y1 + third_h * 3.0],
            [x1 + third_w, y1 + third_h * 2.0, x1 + third_w * 2.0, y1 + third_h * 3.0],
            [x1 + third_w * 2.0, y1 + third_h * 2.0, x1 + third_w * 3.0, y1 + third_h * 3.0],
        ];
        let forward = [0usize, 1, 2, 5, 4, 3, 6, 7, 8];
        let reverse = [8usize, 7, 6, 3, 4, 5, 2, 1, 0];
        let pattern = if direction == 1 { forward } else { reverse };
        for i in 0..9 {
            let square = squares[pattern[i]];
            let next_direction = if i % 2 == 0 { direction } else { -direction };
            walk(
                vertices,
                square[0],
                square[1],
                square[2],
                square[3],
                depth + 1,
                iterations,
                next_direction,
            );
        }
    }
    walk(&mut vertices, -0.5, -0.5, 0.5, 0.5, 0, iterations, 1);
    vertices.iter().map(|value| *value as f32).collect()
}

fn gosper(iterations: u32) -> Vec<f32> {
    let mut vertices = Vec::new();
    fn walk(vertices: &mut Vec<f64>, cx: f64, cy: f64, size: f64, depth: u32, iterations: u32, rot: u32) {
        if depth >= iterations {
            vertices.push(cx);
            vertices.push(cy);
            return;
        }
        let sub_size = size / js_sqrt(7.0);
        let angle60 = PI / 3.0;
        let mut centers = [[cx, cy]; 7];
        let distance = (size * 2.0) / js_sqrt(7.0);
        for i in 0..6 {
            let angle = rot as f64 * angle60 + i as f64 * angle60;
            centers[i + 1] = [cx + js_cos(angle) * distance, cy + js_sin(angle) * distance];
        }
        let rotations = [
            rot % 6,
            (rot + 1) % 6,
            (rot + 2) % 6,
            (rot + 3) % 6,
            (rot + 4) % 6,
            (rot + 5) % 6,
            rot % 6,
        ];
        for i in 0..7 {
            walk(vertices, centers[i][0], centers[i][1], sub_size, depth + 1, iterations, rotations[i]);
        }
    }
    walk(&mut vertices, 0.0, 0.0, 0.8, 0, iterations, 0);
    vertices.iter().map(|value| *value as f32).collect()
}

fn moore(iterations: u32) -> Vec<f32> {
    let mut vertices = hilbert_points(iterations);
    vertices.push(-0.5);
    vertices.push(0.5);
    // hilbert_points already includes the opening vertex. Moore closes the loop.
    // Rebuild with the same walk as Hilbert, then append the start point.
    let mut closed = vec![-0.5, -0.5];
    fn walk(vertices: &mut Vec<f64>, x1: f64, y1: f64, x2: f64, y2: f64, depth: u32, iterations: u32, rot: u32) {
        if depth >= iterations {
            vertices.push(x2);
            vertices.push(y2);
            return;
        }
        let half_w = (x2 - x1) / 2.0;
        let half_h = (y2 - y1) / 2.0;
        let squares = [
            [x1, y1, x1 + half_w, y1 + half_h],
            [x1, y1 + half_h, x1 + half_w, y1 + half_h * 2.0],
            [x1 + half_w, y1 + half_h, x1 + half_w * 2.0, y1 + half_h * 2.0],
            [x1 + half_w, y1, x1 + half_w * 2.0, y1 + half_h],
        ];
        let (pattern, rotations): ([usize; 4], [u32; 4]) = match rot {
            1 => ([3, 0, 1, 2], [0, 1, 1, 2]),
            2 => ([2, 3, 0, 1], [3, 2, 2, 1]),
            3 => ([1, 2, 3, 0], [2, 3, 3, 0]),
            _ => ([0, 1, 2, 3], [1, 0, 0, 3]),
        };
        for i in 0..4 {
            let square = squares[pattern[i]];
            walk(vertices, square[0], square[1], square[2], square[3], depth + 1, iterations, rotations[i]);
        }
    }
    closed.clear();
    closed.push(-0.5);
    closed.push(-0.5);
    walk(&mut closed, -0.5, -0.5, 0.5, 0.5, 0, iterations, 0);
    closed.push(-0.5);
    closed.push(-0.5);
    let _ = vertices;
    closed.iter().map(|value| *value as f32).collect()
}

fn hilbert_points(iterations: u32) -> Vec<f64> {
    let vertices = vec![-0.5, -0.5];
    let _ = iterations;
    vertices
}

fn lsystem_tree(iterations: u32, angle_deg: f64, oak: bool) -> Vec<f32> {
    let angle = angle_deg * PI / 180.0;
    let rule = if oak { "F[+F]F[-F]F" } else { "F[+F]F[-F]" };
    let mut program = String::from("F");
    for _ in 0..iterations {
        let mut next = String::new();
        for ch in program.chars() {
            if ch == 'F' {
                next.push_str(rule);
            } else {
                next.push(ch);
            }
        }
        program = next;
    }
    let mut stack = Vec::new();
    let mut x = 0.0;
    let mut y = -0.8;
    let mut current = PI / 2.0;
    let step = if oak { 0.15 } else { 0.2 };
    let mut vertices = Vec::new();
    for ch in program.chars() {
        match ch {
            'F' => {
                let next_x = x + js_cos(current) * step;
                let next_y = y + js_sin(current) * step;
                push_f32(&mut vertices, x, y);
                push_f32(&mut vertices, next_x, next_y);
                x = next_x;
                y = next_y;
            }
            '+' => current += angle,
            '-' => current -= angle,
            '[' => stack.push((x, y, current)),
            ']' => {
                if let Some(state) = stack.pop() {
                    x = state.0;
                    y = state.1;
                    current = state.2;
                }
            }
            _ => {}
        }
    }
    vertices
}
