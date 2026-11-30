// Longitude/latitude ↔ MGA zone 56 (GDA2020, EPSG:7856), the grid the regional
// flow tiles are in. Transverse Mercator with Krüger's series on the GRS80
// ellipsoid (accurate to well under a millimetre this close to the meridian).
// GDA2020 and WGS84 differ by under a metre here, far below the 10 m cells.

const A = 6378137, F = 1 / 298.257222101;
const K0 = 0.9996, LON0 = 153, FE = 500000, FN = 10000000;
const N = F / (2 - F);
const n2 = N * N, n3 = n2 * N, n4 = n3 * N;
const AA = (A / (1 + N)) * (1 + n2 / 4 + n4 / 64);
const ALPHA = [N / 2 - (2 / 3) * n2 + (5 / 16) * n3, (13 / 48) * n2 - (3 / 5) * n3, (61 / 240) * n3];
const BETA = [N / 2 - (2 / 3) * n2 + (37 / 96) * n3, (1 / 48) * n2 + (1 / 15) * n3, (17 / 480) * n3];
const E = Math.sqrt(F * (2 - F));
const rad = Math.PI / 180;

export function toMGA56(lng, lat) {
  const phi = lat * rad, lam = (lng - LON0) * rad;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - E * Math.atanh(E * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lam)), eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  for (let j = 1; j <= 3; j++) {
    x += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    y += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return [FE + K0 * AA * x, FN + K0 * AA * y];
}

export function fromMGA56(x, y) {
  const xi = (y - FN) / (K0 * AA), eta = (x - FE) / (K0 * AA);
  let xi2 = xi, eta2 = eta;
  for (let j = 1; j <= 3; j++) {
    xi2 -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta2 -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi2) / Math.cosh(eta2));
  // conformal → geodetic latitude by fixed-point iteration
  let phi = chi;
  for (let k = 0; k < 8; k++) {
    phi = Math.asin(Math.tanh(Math.atanh(Math.sin(chi)) + E * Math.atanh(E * Math.sin(phi))));
  }
  const lam = Math.atan2(Math.sinh(eta2), Math.cos(xi2));
  return [LON0 + lam / rad, phi / rad];
}
