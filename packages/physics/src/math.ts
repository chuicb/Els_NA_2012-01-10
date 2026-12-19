/**
 * Minimal D3DX-compatible math used by the physics core.
 *
 * The 2012 client is a DirectX 9 title; every vector / matrix operation that
 * influences gameplay is reproduced here with the exact semantics of the D3DX
 * 9 helpers the original binary calls into:
 *
 *   - D3DXVec3Normalize   (returns the zero vector for a zero-length input)
 *   - D3DXMatrixLookAtLH   (row-major, with the degenerate-axis fallback)
 *   - D3DXMatrixInverse    (general cofactor inverse)
 *
 * Row-major layout: m[row * 4 + col], matching D3DXMATRIX.
 */

export type Vec3 = readonly [x: number, y: number, z: number];
/** A vector whose components can be written to (the unit's world position). */
export type MutableVec3 = [x: number, y: number, z: number];
export type Mat4 = Float64Array;

/** D3DX_DEGENERATE_EPSILON */
export const DEGENERATE_EPSILON = 1e-6;

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return [x, y, z];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function length3(a: Vec3): number {
  return Math.sqrt(dot3(a, a));
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function scale3(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

/** D3DXVec3Normalize — a zero-length input yields the zero vector. */
export function normalize3(a: Vec3): Vec3 {
  const len = length3(a);
  if (len === 0) return [0, 0, 0];
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function identity4(): Mat4 {
  const m = new Float64Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

/**
 * D3DXMatrixLookAtLH.
 *
 * The branch structure follows `d3dx9math.h` literally, including the
 * degenerate cases, because the client uses the singular result on purpose
 * (see `deriveLineGeometry`):
 *
 *   - `|zaxis.x| > D3DX_DEGENERATE_EPSILON` → `xaxis = normalize(up × zaxis)`
 *   - `|zaxis.y| > D3DX_DEGENERATE_EPSILON` → the x and y axes are swapped,
 *     which yields a *singular* matrix for a vertical view direction
 *   - otherwise → `xaxis = (1, 0, 0)`
 *
 * The matrix is stored the way the binary reads it: the D3DX element `_rc`
 * lives at index `4 * (r - 1) + (c - 1)`, i.e. `m[0..2]` is the first row
 * `(xaxis.x, yaxis.x, zaxis.x)`.
 *
 * @param eye    camera position
 * @param lookAt target
 * @param up     up vector
 */
export function lookAtLH(eye: Vec3, lookAt: Vec3, up: Vec3): Mat4 {
  const zaxis = normalize3(sub3(lookAt, eye));
  let xaxis: Vec3;

  if (Math.abs(zaxis[0]) > DEGENERATE_EPSILON) {
    xaxis = normalize3(cross3(up, zaxis));
  } else if (Math.abs(zaxis[1]) > DEGENERATE_EPSILON) {
    // swap the x and y axes
    xaxis = [zaxis[2], 0, -zaxis[0]];
  } else {
    // x and z are parallel — pick any axis perpendicular to z
    xaxis = [1, 0, 0];
  }

  const yaxis = cross3(zaxis, xaxis);

  const m = new Float64Array(16);
  m[0] = xaxis[0];
  m[1] = yaxis[0];
  m[2] = zaxis[0];
  m[3] = 0;
  m[4] = xaxis[1];
  m[5] = yaxis[1];
  m[6] = zaxis[1];
  m[7] = 0;
  m[8] = xaxis[2];
  m[9] = yaxis[2];
  m[10] = zaxis[2];
  m[11] = 0;
  m[12] = -dot3(xaxis, eye);
  m[13] = -dot3(yaxis, eye);
  m[14] = -dot3(zaxis, eye);
  m[15] = 1;
  return m;
}

/**
 * The 16 cofactors of a 4×4 matrix — the intermediate of the D3DX inverse.
 *
 * The cofactor expressions below are the ones D3DX uses, written with named
 * elements so the row/column mapping stays readable:
 *
 *   m_rc  =  m[r * 4 + c]      (row-major, like D3DXMATRIX)
 */
function cofactors4(m: Mat4): Float64Array {
  const e = m as unknown as readonly [
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
  ];
  const [m00, m01, m02, m03, m10, m11, m12, m13, m20, m21, m22, m23, m30, m31, m32, m33] = e;

  const inv = new Float64Array(16);

  // --- row 0 -------------------------------------------------------------
  inv[0] = m11 * m22 * m33 - m11 * m23 * m32 - m21 * m12 * m33 +
    m21 * m13 * m32 + m31 * m12 * m23 - m31 * m13 * m22;
  inv[1] = -m01 * m22 * m33 + m01 * m23 * m32 + m21 * m02 * m33 -
    m21 * m03 * m32 - m31 * m02 * m23 + m31 * m03 * m22;
  inv[2] = m01 * m12 * m33 - m01 * m13 * m32 - m11 * m02 * m33 +
    m11 * m03 * m32 + m31 * m02 * m13 - m31 * m03 * m12;
  inv[3] = -m01 * m12 * m23 + m01 * m13 * m22 + m11 * m02 * m23 -
    m11 * m03 * m22 - m21 * m02 * m13 + m21 * m03 * m12;

  // --- row 1 -------------------------------------------------------------
  inv[4] = -m10 * m22 * m33 + m10 * m23 * m32 + m20 * m12 * m33 -
    m20 * m13 * m32 - m30 * m12 * m23 + m30 * m13 * m22;
  inv[5] = m00 * m22 * m33 - m00 * m23 * m32 - m20 * m02 * m33 +
    m20 * m03 * m32 + m30 * m02 * m23 - m30 * m03 * m22;
  inv[6] = -m00 * m12 * m33 + m00 * m13 * m32 + m10 * m02 * m33 -
    m10 * m03 * m32 - m30 * m02 * m13 + m30 * m03 * m12;
  inv[7] = m00 * m12 * m23 - m00 * m13 * m22 - m10 * m02 * m23 +
    m10 * m03 * m22 + m20 * m02 * m13 - m20 * m03 * m12;

  // --- row 2 -------------------------------------------------------------
  inv[8] = m10 * m21 * m33 - m10 * m23 * m31 - m20 * m11 * m33 +
    m20 * m13 * m31 + m30 * m11 * m23 - m30 * m13 * m21;
  inv[9] = -m00 * m21 * m33 + m00 * m23 * m31 + m20 * m01 * m33 -
    m20 * m03 * m31 - m30 * m01 * m23 + m30 * m03 * m21;
  inv[10] = m00 * m11 * m33 - m00 * m13 * m31 - m10 * m01 * m33 +
    m10 * m03 * m31 + m30 * m01 * m13 - m30 * m03 * m11;
  inv[11] = -m00 * m11 * m23 + m00 * m13 * m31 + m10 * m01 * m23 -
    m10 * m03 * m31 - m20 * m01 * m13 + m20 * m03 * m11;

  // --- row 3 -------------------------------------------------------------
  inv[12] = -m10 * m21 * m32 + m10 * m22 * m31 + m20 * m11 * m32 -
    m20 * m12 * m31 - m30 * m11 * m22 + m30 * m12 * m21;
  inv[13] = m00 * m21 * m32 - m00 * m22 * m31 - m20 * m01 * m32 +
    m20 * m02 * m31 + m30 * m01 * m22 - m30 * m02 * m21;
  inv[14] = -m00 * m11 * m32 + m00 * m12 * m31 + m10 * m01 * m32 -
    m10 * m02 * m31 - m30 * m01 * m12 + m30 * m02 * m11;
  inv[15] = m00 * m11 * m22 - m00 * m12 * m21 - m10 * m01 * m22 +
    m10 * m02 * m21 + m20 * m01 * m12 - m20 * m02 * m11;

  return inv;
}

/**
 * D3DXMatrixInverse — general cofactor inverse, row-major.
 */
export function inverse4(m: Mat4): Mat4 {
  const inv = cofactors4(m);
  const e = m as unknown as readonly [
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
  ];
  const det = e[0] * inv[0]! + e[1] * inv[4]! + e[2] * inv[8]! + e[3] * inv[12]!;
  if (det === 0) return identity4();
  const invDet = 1 / det;
  for (let i = 0; i < 16; i++) inv[i] = inv[i]! * invDet;
  return inv;
}

/**
 * The determinant of a 4×4 matrix in the D3DX element order.
 */
export function determinant4(m: Mat4): number {
  const inv = cofactors4(m);
  const e = m as unknown as readonly [
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
  ];
  return e[0] * inv[0]! + e[1] * inv[4]! + e[2] * inv[8]! + e[3] * inv[12]!;
}

/**
 * D3DXMatrixInverse, but faithful to the failure mode of the original:
 * for a singular matrix the D3DX routine returns an error code and leaves
 * the destination buffer *untouched* instead of writing an identity.
 *
 * `sub_47BE90` ignores that return value and reads the (uninitialised)
 * buffer anyway, so the caller has to know whether the inversion worked.
 * This port returns `null` for the singular case so the caller can decide.
 */
export function inverse4Checked(m: Mat4): Mat4 | null {
  if (determinant4(m) === 0) return null;
  return inverse4(m);
}

/** Degrees per radian, exactly as the client uses it (57.2957763671875). */
export const RAD_TO_DEG = 57.2957763671875;
