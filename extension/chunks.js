// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Ports preserve order. The receiver joins all string fragments when the
// final metadata object arrives. The slice size counts UTF-16 code units.
function sendHistory(port, json) {
  const size = 512 * 1024;
  for (let offset = 0; offset < json.length; offset += size) {
    port.postMessage(json.slice(offset, offset + size));
  }
}
