/* Paycompare Long Tail: small QR code encoder.
   Byte mode, error correction level M, versions 1 to 20.
   Written for this project so the page needs no third party script.
   Capacity and block tables follow the QR specification.
   Exposes window.PaycompareQR.draw(canvas, text) and, under Node,
   module.exports = { encodeMatrix } for tests. */
(function (global) {
  "use strict";

  // Error correction blocks per version at level M:
  // [ [blockCount, totalCodewordsPerBlock, dataCodewordsPerBlock], ... ]
  var EC_BLOCKS_M = [
    [[1, 26, 16]], [[1, 44, 28]], [[1, 70, 44]], [[2, 50, 32]],
    [[2, 67, 43]], [[4, 43, 27]], [[4, 49, 31]], [[2, 60, 38], [2, 61, 39]],
    [[3, 58, 36], [2, 59, 37]], [[4, 69, 43], [1, 70, 44]],
    [[1, 80, 50], [4, 81, 51]], [[6, 58, 36], [2, 59, 37]],
    [[8, 59, 37], [1, 60, 38]], [[4, 64, 40], [5, 65, 41]],
    [[5, 65, 41], [5, 66, 42]], [[7, 73, 45], [3, 74, 46]],
    [[10, 74, 46], [1, 75, 47]], [[9, 69, 43], [4, 70, 44]],
    [[3, 70, 44], [11, 71, 45]], [[3, 67, 41], [13, 68, 42]]
  ];

  var ALIGNMENT = [
    [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38],
    [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58],
    [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74],
    [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]
  ];

  // Format information strings for level M, masks 0 to 7.
  var FORMAT_M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];
  // Version information for versions 7 and above (index 0 is version 7).
  var VERSION_INFO = [0x07c94, 0x085bc, 0x09a99, 0x0a4d3, 0x0bbf6, 0x0c762,
    0x0d847, 0x0e60d, 0x0f928, 0x10b78, 0x1145d, 0x12a17, 0x13532, 0x149a6];

  // Galois field tables for Reed-Solomon.
  var EXP = new Array(512), LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x; LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1).fill(0);
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= gfMul(poly[j], EXP[i]);
        next[j + 1] ^= poly[j];
      }
      poly = next;
    }
    return poly; // highest degree last
  }

  function rsRemainder(data, degree) {
    var gen = rsGenerator(degree);
    var result = new Array(degree).fill(0);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ result.shift();
      result.push(0);
      if (factor !== 0) {
        for (var j = 0; j < degree; j++) {
          result[j] ^= gfMul(gen[degree - 1 - j], factor);
        }
      }
    }
    return result;
  }

  function dataCapacity(version) {
    return EC_BLOCKS_M[version - 1].reduce(function (sum, b) {
      return sum + b[0] * b[2];
    }, 0);
  }

  function utf8Bytes(text) {
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(text));
    }
    var encoded = unescape(encodeURIComponent(text));
    var bytes = [];
    for (var i = 0; i < encoded.length; i++) bytes.push(encoded.charCodeAt(i));
    return bytes;
  }

  function buildDataCodewords(bytes, version) {
    var capacity = dataCapacity(version);
    var countBits = version <= 9 ? 8 : 16;
    var bits = [];
    function push(value, length) {
      for (var i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    }
    push(0x4, 4); // byte mode
    push(bytes.length, countBits);
    bytes.forEach(function (b) { push(b, 8); });
    var capacityBits = capacity * 8;
    if (bits.length > capacityBits) return null;
    var terminator = Math.min(4, capacityBits - bits.length);
    for (var i = 0; i < terminator; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    var pads = [0xec, 0x11], padIndex = 0;
    while (bits.length < capacityBits) {
      push(pads[padIndex % 2], 8);
      padIndex++;
    }
    var codewords = [];
    for (var k = 0; k < bits.length; k += 8) {
      var byte = 0;
      for (var m = 0; m < 8; m++) byte = (byte << 1) | bits[k + m];
      codewords.push(byte);
    }
    return codewords;
  }

  function interleave(dataCodewords, version) {
    var blocks = [], offset = 0;
    EC_BLOCKS_M[version - 1].forEach(function (group) {
      for (var i = 0; i < group[0]; i++) {
        var data = dataCodewords.slice(offset, offset + group[2]);
        offset += group[2];
        var ec = rsRemainder(data, group[1] - group[2]);
        blocks.push({ data: data, ec: ec });
      }
    });
    var result = [];
    var maxData = Math.max.apply(null, blocks.map(function (b) { return b.data.length; }));
    var maxEc = Math.max.apply(null, blocks.map(function (b) { return b.ec.length; }));
    var i, j;
    for (i = 0; i < maxData; i++) {
      for (j = 0; j < blocks.length; j++) {
        if (i < blocks[j].data.length) result.push(blocks[j].data[i]);
      }
    }
    for (i = 0; i < maxEc; i++) {
      for (j = 0; j < blocks.length; j++) {
        if (i < blocks[j].ec.length) result.push(blocks[j].ec[i]);
      }
    }
    return result;
  }

  function makeMatrix(version) {
    var size = version * 4 + 17;
    var modules = [], reserved = [];
    for (var y = 0; y < size; y++) {
      modules.push(new Array(size).fill(0));
      reserved.push(new Array(size).fill(false));
    }
    function set(x, y, dark) {
      if (x >= 0 && x < size && y >= 0 && y < size) {
        modules[y][x] = dark ? 1 : 0;
        reserved[y][x] = true;
      }
    }
    function finder(x0, y0) {
      for (var dy = -1; dy <= 7; dy++) {
        for (var dx = -1; dx <= 7; dx++) {
          var x = x0 + dx, y = y0 + dy;
          var dark = (dx >= 0 && dx <= 6 && (dy === 0 || dy === 6)) ||
            (dy >= 0 && dy <= 6 && (dx === 0 || dx === 6)) ||
            (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
          set(x, y, dark);
        }
      }
    }
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
    // Timing patterns.
    for (var i = 8; i < size - 8; i++) {
      set(i, 6, i % 2 === 0);
      set(6, i, i % 2 === 0);
    }
    // Alignment patterns.
    var positions = ALIGNMENT[version - 1];
    positions.forEach(function (cy) {
      positions.forEach(function (cx) {
        var corner = (cx === positions[0] && cy === positions[0]) ||
          (cx === positions[positions.length - 1] && cy === positions[0]) ||
          (cx === positions[0] && cy === positions[positions.length - 1]);
        if (positions.length > 1 && corner) return;
        for (var dy = -2; dy <= 2; dy++) {
          for (var dx = -2; dx <= 2; dx++) {
            set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      });
    });
    // Reserve format information areas and the dark module.
    for (var f = 0; f < 9; f++) {
      if (!reserved[8][f]) set(f, 8, 0);
      if (!reserved[f][8]) set(8, f, 0);
    }
    for (var g = 0; g < 8; g++) {
      set(size - 1 - g, 8, 0);
      set(8, size - 1 - g, 0);
    }
    set(8, size - 8, 1); // dark module
    // Version information areas.
    if (version >= 7) {
      for (var v = 0; v < 18; v++) {
        var bit = (VERSION_INFO[version - 7] >>> v) & 1;
        set(Math.floor(v / 3), size - 11 + (v % 3), bit);
        set(size - 11 + (v % 3), Math.floor(v / 3), bit);
      }
    }
    return { modules: modules, reserved: reserved, size: size };
  }

  function placeData(matrix, codewords) {
    var size = matrix.size, modules = matrix.modules, reserved = matrix.reserved;
    var bits = [];
    codewords.forEach(function (byte) {
      for (var i = 7; i >= 0; i--) bits.push((byte >>> i) & 1);
    });
    var index = 0, upward = true;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var step = 0; step < size; step++) {
        var y = upward ? size - 1 - step : step;
        for (var dx = 0; dx < 2; dx++) {
          var x = right - dx;
          if (!reserved[y][x]) {
            modules[y][x] = index < bits.length ? bits[index] : 0;
            index++;
          }
        }
      }
      upward = !upward;
    }
  }

  var MASK_FNS = [
    function (x, y) { return (x + y) % 2 === 0; },
    function (x, y) { return y % 2 === 0; },
    function (x, y) { return x % 3 === 0; },
    function (x, y) { return (x + y) % 3 === 0; },
    function (x, y) { return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0; },
    function (x, y) { var p = x * y; return (p % 2) + (p % 3) === 0; },
    function (x, y) { var p = x * y; return ((p % 2) + (p % 3)) % 2 === 0; },
    function (x, y) { return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; }
  ];

  function applyMask(matrix, mask) {
    var size = matrix.size, out = matrix.modules.map(function (row) { return row.slice(); });
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (!matrix.reserved[y][x] && MASK_FNS[mask](x, y)) out[y][x] ^= 1;
      }
    }
    // Format information for this mask.
    var format = FORMAT_M[mask];
    var i, bit;
    for (i = 0; i < 15; i++) {
      bit = (format >>> i) & 1;
      // First copy, around the top left finder. Coordinates are (x, y),
      // stored as out[y][x].
      if (i < 6) out[i][8] = bit;
      else if (i === 6) out[7][8] = bit;
      else if (i === 7) out[8][8] = bit;
      else if (i === 8) out[8][7] = bit;
      else out[8][14 - i] = bit;
      // Second copy, split along the other two finders.
      if (i < 8) out[8][size - 1 - i] = bit;
      else out[size - 15 + i][8] = bit;
    }
    out[size - 8][8] = 1; // dark module
    return out;
  }

  function penalty(modules) {
    var size = modules.length, score = 0, x, y, run, colour;
    // Rule 1: runs of five or more in rows and columns.
    for (y = 0; y < size; y++) {
      run = 1;
      for (x = 1; x < size; x++) {
        if (modules[y][x] === modules[y][x - 1]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    for (x = 0; x < size; x++) {
      run = 1;
      for (y = 1; y < size; y++) {
        if (modules[y][x] === modules[y - 1][x]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
    // Rule 2: same colour blocks of 2 by 2.
    for (y = 0; y < size - 1; y++) {
      for (x = 0; x < size - 1; x++) {
        colour = modules[y][x];
        if (colour === modules[y][x + 1] && colour === modules[y + 1][x] &&
            colour === modules[y + 1][x + 1]) score += 3;
      }
    }
    // Rule 3: finder like patterns with a four module light run.
    var patternA = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    var patternB = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    function matches(line, start, pattern) {
      for (var i = 0; i < 11; i++) if (line[start + i] !== pattern[i]) return false;
      return true;
    }
    for (y = 0; y < size; y++) {
      for (x = 0; x + 11 <= size; x++) {
        if (matches(modules[y], x, patternA) || matches(modules[y], x, patternB)) score += 40;
      }
    }
    for (x = 0; x < size; x++) {
      var column = modules.map(function (row) { return row[x]; });
      for (y = 0; y + 11 <= size; y++) {
        if (matches(column, y, patternA) || matches(column, y, patternB)) score += 40;
      }
    }
    // Rule 4: balance of dark and light modules.
    var dark = 0;
    modules.forEach(function (row) {
      row.forEach(function (cell) { dark += cell; });
    });
    var percent = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(percent - 50) / 5) * 10;
    return score;
  }

  function encodeMatrix(text) {
    var bytes = utf8Bytes(text);
    for (var version = 1; version <= 20; version++) {
      var data = buildDataCodewords(bytes, version);
      if (!data) continue;
      var matrix = makeMatrix(version);
      placeData(matrix, interleave(data, version));
      var best = null, bestScore = Infinity;
      for (var mask = 0; mask < 8; mask++) {
        var candidate = applyMask(matrix, mask);
        var score = penalty(candidate);
        if (score < bestScore) { bestScore = score; best = candidate; }
      }
      return { version: version, size: matrix.size, modules: best };
    }
    throw new Error("Text is too long for a QR code.");
  }

  function draw(canvas, text) {
    var qr = encodeMatrix(text);
    var quiet = 4;
    var total = qr.size + quiet * 2;
    var scale = Math.max(1, Math.floor(canvas.width / total));
    var drawn = total * scale;
    var offset = Math.floor((canvas.width - drawn) / 2);
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#071a35";
    for (var y = 0; y < qr.size; y++) {
      for (var x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) {
          ctx.fillRect(offset + (x + quiet) * scale, offset + (y + quiet) * scale, scale, scale);
        }
      }
    }
    return qr;
  }

  var api = { encodeMatrix: encodeMatrix, draw: draw,
    _test: { buildDataCodewords: buildDataCodewords, interleave: interleave,
      utf8Bytes: utf8Bytes, rsRemainder: rsRemainder } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.PaycompareQR = api;
})(typeof window !== "undefined" ? window : globalThis);
