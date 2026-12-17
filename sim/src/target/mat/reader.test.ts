// Unit tests of the MAT v5 reader (plan section 5, WP target-matloader; formats of section 4.15).
import { describe, expect, it } from "vitest";
import { zlibSync } from "fflate";
import { readMat } from "./reader";
import { MatError } from "./types";
import type { MatValue } from "./types";
import {
  MI, MX, ascii, cell, complexArray, compressed, concat, element, encode, header, matFile, matrixElement,
  num, smallElement, sparse, str, struct, typed,
} from "./testkit";

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(MatError);
    expect((e as MatError).name).toBe("MatError");
    return (e as MatError).code;
  }
  return undefined;
}

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  return "";
}

const doubleMatrix = (name: string, rows: number[][]) => encode(name, num(rows));

describe("header checks", () => {
  it("refuses v7.3 by its header text, with advice to save as -v7 or -v6", () => {
    const bytes = concat([header({ text: "MATLAB 7.3 MAT-file, Platform: GLNXA64, HDF5 schema 1.00 ." }), new Uint8Array(400)]);
    expect(codeOf(() => readMat(bytes))).toBe("mat-v73");
    const msg = messageOf(() => readMat(bytes));
    expect(msg).toMatch(/7\.3/);
    expect(msg).toMatch(/-v7/);
  });

  it("refuses v7.3 by the HDF5 signature at byte 512", () => {
    const bytes = new Uint8Array(528);
    bytes.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a], 512);
    expect(codeOf(() => readMat(bytes))).toBe("mat-v73");
  });

  it("recognises a v4 file by its small leading type code", () => {
    // v4 header: type 0 (double, full), mrows 2, ncols 1, imagf 0, namlen 2, then "x\0" and data.
    const v4 = concat([typed(MI.INT32, [0, 2, 1, 0, 2]), ascii("x\0"), typed(MI.DOUBLE, [1, 2])]);
    expect(codeOf(() => readMat(v4))).toBe("mat-v4");
  });

  it("calls garbage not v5", () => {
    const junk = Uint8Array.from({ length: 200 }, (_, k) => (k * 97 + 13) & 0xff);
    expect(codeOf(() => readMat(junk))).toBe("mat-not-v5");
    expect(codeOf(() => readMat(new Uint8Array(0)))).toBe("mat-not-v5");
    expect(codeOf(() => readMat(ascii("hello")))).toBe("mat-not-v5");
  });

  it("refuses big-endian files", () => {
    const bytes = concat([header({ indicator: "MI" }), doubleMatrix("x", [[1]])]);
    expect(codeOf(() => readMat(bytes))).toBe("mat-big-endian");
  });

  it("reports a cut-off header, a bad indicator and an unknown version", () => {
    expect(codeOf(() => readMat(header().slice(0, 100)))).toBe("mat-corrupt");
    expect(codeOf(() => readMat(header({ indicator: "XX" })))).toBe("mat-corrupt");
    expect(codeOf(() => readMat(header({ version: 0x0200 })))).toBe("mat-not-v5");
  });

  it("reads a header-only file as no variables", () => {
    expect(readMat(header())).toEqual({});
  });
});

describe("truncated and corrupt data", () => {
  const good = matFile(doubleMatrix("x", [[1, 2], [3, 4]]), encode("s", struct({ a: num([[1]]), b: cell([str("hi")]) })));

  it("every truncation inside the data is mat-corrupt, with the offset in the message", () => {
    for (let cut = 129; cut < good.length; cut++) {
      const part = good.slice(0, cut);
      const code = codeOf(() => readMat(part));
      // A cut that falls exactly between two variables leaves a valid shorter file.
      if (code === undefined) {
        expect(Object.keys(readMat(part))).toEqual(["x"]);
        continue;
      }
      expect(code, `cut at ${cut}`).toBe("mat-corrupt");
    }
    expect(messageOf(() => readMat(good.slice(0, 140)))).toMatch(/at byte \d+/);
  });

  it("an unknown top-level element type is mat-corrupt", () => {
    expect(codeOf(() => readMat(matFile(element(MI.DOUBLE, typed(MI.DOUBLE, [1])))))).toBe("mat-corrupt");
  });

  it("a wrong element count is mat-corrupt", () => {
    const bad = matrixElement({ cls: MX.DOUBLE, dims: [2, 2], name: "x", body: [element(MI.DOUBLE, typed(MI.DOUBLE, [1, 2, 3]))] });
    expect(codeOf(() => readMat(matFile(bad)))).toBe("mat-corrupt");
  });

  it("an unknown array class is mat-corrupt", () => {
    const bad = matrixElement({ cls: 30, dims: [1, 1], name: "x", body: [element(MI.DOUBLE, typed(MI.DOUBLE, [1]))] });
    expect(codeOf(() => readMat(matFile(bad)))).toBe("mat-corrupt");
  });

  it("a compressed element that is not zlib is mat-corrupt", () => {
    expect(codeOf(() => readMat(matFile(element(MI.COMPRESSED, ascii("not a zlib stream")))))).toBe("mat-corrupt");
  });

  it("a cell or struct that claims more items than it can hold is mat-corrupt", () => {
    const bigCell = matrixElement({ cls: MX.CELL, dims: [1000000, 1000], name: "c", body: [] });
    expect(codeOf(() => readMat(matFile(bigCell)))).toBe("mat-corrupt");
    const hugeEmptyStruct = matrixElement({
      cls: MX.STRUCT, dims: [10000000, 1], name: "s", body: [smallElement(MI.INT32, typed(MI.INT32, [1])), element(MI.INT8, new Uint8Array(0))],
    });
    expect(codeOf(() => readMat(matFile(hugeEmptyStruct)))).toBe("mat-corrupt");
  });
});

describe("numeric arrays", () => {
  it("reads a double matrix column-major with its dims", () => {
    const vars = readMat(matFile(doubleMatrix("x", [[1, 2, 3], [4, 5, 6]])));
    const x = vars.x;
    expect(x.kind).toBe("numeric");
    if (x.kind !== "numeric") return;
    expect(x.cls).toBe("double");
    expect([...x.dims]).toEqual([2, 3]);
    expect(Array.from(x.re)).toEqual([1, 4, 2, 5, 3, 6]);
    expect(x.im).toBeUndefined();
    expect(x.logical).toBe(false);
  });

  it("converts by the stored type and reports by the class (narrowed storage)", () => {
    const x = matrixElement({ cls: MX.DOUBLE, dims: [2, 3], name: "x", body: [element(MI.UINT8, typed(MI.UINT8, [1, 4, 2, 5, 3, 6]))] });
    // Two int16 values are 4 bytes: a small data element.
    const y = matrixElement({ cls: MX.DOUBLE, dims: [1, 2], name: "y", body: [smallElement(MI.INT16, typed(MI.INT16, [-300, 7]))] });
    const z = matrixElement({
      cls: MX.DOUBLE, dims: [1, 2], name: "z", complex: true,
      body: [element(MI.INT8, typed(MI.INT8, [1, -2])), element(MI.DOUBLE, typed(MI.DOUBLE, [0.5, 0.25]))],
    });
    const s = matrixElement({ cls: MX.CHAR, dims: [1, 3], name: "s", body: [element(MI.UINT16, typed(MI.UINT16, [67, 77, 67]))] });
    const t = matrixElement({ cls: MX.UINT8, dims: [1, 3], name: "t", logical: true, body: [element(MI.UINT8, typed(MI.UINT8, [1, 0, 1]))] });
    const vars = readMat(matFile(x, y, z, s, t));
    expect(Object.keys(vars).sort()).toEqual(["s", "t", "x", "y", "z"]);
    expect(vars.x).toEqual({ kind: "numeric", cls: "double", dims: [2, 3], re: Float64Array.from([1, 4, 2, 5, 3, 6]), logical: false });
    expect(vars.y).toEqual({ kind: "numeric", cls: "double", dims: [1, 2], re: Float64Array.from([-300, 7]), logical: false });
    expect(vars.z).toEqual({
      kind: "numeric", cls: "double", dims: [1, 2], re: Float64Array.from([1, -2]), im: Float64Array.from([0.5, 0.25]), logical: false,
    });
    expect(vars.s).toEqual({ kind: "char", dims: [1, 3], rows: ["CMC"] });
    expect(vars.t).toEqual({ kind: "numeric", cls: "uint8", dims: [1, 3], re: Float64Array.from([1, 0, 1]), logical: true });
  });

  it("reads every stored integer and float type", () => {
    const cases: [number, number[]][] = [
      [MI.INT8, [-128, 127]], [MI.UINT8, [0, 255]], [MI.INT16, [-32768, 32767]], [MI.UINT16, [0, 65535]],
      [MI.INT32, [-2147483648, 2147483647]], [MI.UINT32, [0, 4294967295]], [MI.SINGLE, [0.5, -1.25]],
      [MI.DOUBLE, [Math.PI, -1e300]], [MI.INT64, [-(2 ** 53), 2 ** 40]], [MI.UINT64, [0, 2 ** 53]],
    ];
    const els = cases.map(([type, values], k) =>
      matrixElement({ cls: MX.DOUBLE, dims: [1, 2], name: `v${k}`, body: [element(type, typed(type, values))] }));
    const vars = readMat(matFile(...els));
    cases.forEach(([, values], k) => {
      const v = vars[`v${k}`];
      expect(v.kind === "numeric" ? Array.from(v.re) : null, `type ${cases[k][0]}`).toEqual(values);
    });
  });

  it("reports integer classes by name", () => {
    const el = matrixElement({ cls: MX.INT32, dims: [1, 1], name: "k", body: [smallElement(MI.INT32, typed(MI.INT32, [-5]))] });
    const k = readMat(matFile(el)).k;
    expect(k.kind === "numeric" && k.cls).toBe("int32");
  });

  it("reads empty matrices, including a zero-byte miMATRIX", () => {
    const e1 = matrixElement({ cls: MX.DOUBLE, dims: [0, 0], name: "e", body: [element(MI.DOUBLE, new Uint8Array(0))] });
    const e2 = matrixElement({ cls: MX.DOUBLE, dims: [1, 0], name: "f", body: [] });
    const c = matrixElement({ cls: MX.CELL, dims: [1, 2], name: "c", body: [element(MI.MATRIX, new Uint8Array(0)), doubleMatrix("", [[7]])] });
    const vars = readMat(matFile(e1, e2, c));
    expect(vars.e).toEqual({ kind: "numeric", cls: "double", dims: [0, 0], re: new Float64Array(0), logical: false });
    expect(vars.f).toEqual({ kind: "numeric", cls: "double", dims: [1, 0], re: new Float64Array(0), logical: false });
    const cv = vars.c;
    expect(cv.kind).toBe("cell");
    if (cv.kind !== "cell") return;
    expect(cv.items[0]).toEqual({ kind: "numeric", cls: "double", dims: [0, 0], re: new Float64Array(0), logical: false });
    expect(cv.items[1]).toEqual(num([[7]]));
  });

  it("keeps N-D dims", () => {
    const v = complexArray([2, 2, 2], [1, 2, 3, 4, 5, 6, 7, 8], [8, 7, 6, 5, 4, 3, 2, 1]);
    expect(readMat(matFile(encode("y", v))).y).toEqual(v);
  });
});

describe("sparse arrays", () => {
  it("reads a 2 x 2 sparse matrix", () => {
    // [[0, 2], [3, 0]] -> column 0: (1, 3); column 1: (0, 2)
    const el = matrixElement({
      cls: MX.SPARSE, dims: [2, 2], name: "q", nzmax: 2,
      body: [element(MI.INT32, typed(MI.INT32, [1, 0])), element(MI.INT32, typed(MI.INT32, [0, 1, 2])), element(MI.DOUBLE, typed(MI.DOUBLE, [3, 2]))],
    });
    const q = readMat(matFile(el)).q;
    expect(q).toEqual({ kind: "sparse", dims: [2, 2], ir: Int32Array.from([1, 0]), jc: Int32Array.from([0, 1, 2]), re: Float64Array.from([3, 2]), logical: false });
  });

  it("trims nzmax padding and reads complex and logical sparse arrays", () => {
    const padded = matrixElement({
      cls: MX.SPARSE, dims: [3, 1], name: "p", nzmax: 3,
      body: [element(MI.INT32, typed(MI.INT32, [2, 0, 0])), element(MI.INT32, typed(MI.INT32, [0, 1])), element(MI.DOUBLE, typed(MI.DOUBLE, [5, 0, 0]))],
    });
    const cplx = matrixElement({
      cls: MX.SPARSE, dims: [1, 2], name: "c", complex: true, nzmax: 1,
      body: [element(MI.INT32, typed(MI.INT32, [0])), element(MI.INT32, typed(MI.INT32, [0, 0, 1])),
        element(MI.DOUBLE, typed(MI.DOUBLE, [1.5])), element(MI.DOUBLE, typed(MI.DOUBLE, [-2]))],
    });
    const logicalNoValues = matrixElement({
      cls: MX.SPARSE, dims: [2, 1], name: "l", logical: true, nzmax: 1,
      body: [element(MI.INT32, typed(MI.INT32, [1])), element(MI.INT32, typed(MI.INT32, [0, 1]))],
    });
    const vars = readMat(matFile(padded, cplx, logicalNoValues));
    expect(vars.p).toEqual({ kind: "sparse", dims: [3, 1], ir: Int32Array.from([2]), jc: Int32Array.from([0, 1]), re: Float64Array.from([5]), logical: false });
    expect(vars.c).toEqual({
      kind: "sparse", dims: [1, 2], ir: Int32Array.from([0]), jc: Int32Array.from([0, 0, 1]), re: Float64Array.from([1.5]), im: Float64Array.from([-2]), logical: false,
    });
    expect(vars.l).toEqual({ kind: "sparse", dims: [2, 1], ir: Int32Array.from([1]), jc: Int32Array.from([0, 1]), re: Float64Array.from([1]), logical: true });
  });

  it("refuses row indices out of range and decreasing column starts", () => {
    const badRow = matrixElement({
      cls: MX.SPARSE, dims: [2, 1], name: "b", nzmax: 1,
      body: [element(MI.INT32, typed(MI.INT32, [2])), element(MI.INT32, typed(MI.INT32, [0, 1])), element(MI.DOUBLE, typed(MI.DOUBLE, [1]))],
    });
    const badJc = matrixElement({
      cls: MX.SPARSE, dims: [2, 2], name: "b", nzmax: 1,
      body: [element(MI.INT32, typed(MI.INT32, [0])), element(MI.INT32, typed(MI.INT32, [0, 1, 0])), element(MI.DOUBLE, typed(MI.DOUBLE, [1]))],
    });
    expect(codeOf(() => readMat(matFile(badRow)))).toBe("mat-corrupt");
    expect(codeOf(() => readMat(matFile(badJc)))).toBe("mat-corrupt");
  });
});

describe("char arrays", () => {
  it("splits a char matrix into rows (column-major data)", () => {
    // rows "ab", "cd" -> data a c b d
    const el = matrixElement({ cls: MX.CHAR, dims: [2, 2], name: "m", body: [element(MI.UINT16, typed(MI.UINT16, [97, 99, 98, 100]))] });
    expect(readMat(matFile(el)).m).toEqual({ kind: "char", dims: [2, 2], rows: ["ab", "cd"] });
  });

  it("decodes UTF-8, UTF-16 and UTF-32 storage", () => {
    const utf8 = matrixElement({ cls: MX.CHAR, dims: [1, 4], name: "a", body: [element(MI.UTF8, new TextEncoder().encode("Hzµ!"))] });
    const utf16 = matrixElement({ cls: MX.CHAR, dims: [1, 2], name: "b", body: [smallElement(MI.UTF16, typed(MI.UTF16, [0x3b1, 0x3b2]))] });
    const utf32 = matrixElement({ cls: MX.CHAR, dims: [1, 2], name: "c", body: [element(MI.UTF32, typed(MI.UTF32, [0x41, 0x42]))] });
    const vars = readMat(matFile(utf8, utf16, utf32));
    expect(vars.a).toEqual({ kind: "char", dims: [1, 4], rows: ["Hzµ!"] });
    expect(vars.b).toEqual({ kind: "char", dims: [1, 2], rows: ["αβ"] });
    expect(vars.c).toEqual({ kind: "char", dims: [1, 2], rows: ["AB"] });
  });

  it("reads an empty string", () => {
    const el = matrixElement({ cls: MX.CHAR, dims: [0, 0], name: "e", body: [element(MI.UTF8, new Uint8Array(0))] });
    expect(readMat(matFile(el)).e).toEqual({ kind: "char", dims: [0, 0], rows: [] });
  });
});

describe("cells and structs", () => {
  it("reads a nested struct with a cell, column-major, and round-trips through the writer", () => {
    const value = struct({
      options: struct({ model: str("CMC"), Nmodes: num([[4]]) }),
      A: cell([num([[0, 1], [0, 0]]), sparse([[0, 0], [1, 0]])]),
      names: cell([str("a"), str("bc")], true),
      empty: cell([]),
    });
    const vars = readMat(matFile(encode("DCM", value)));
    expect(vars.DCM).toEqual(value);
  });

  it("reads struct arrays element by element", () => {
    const value: MatValue = {
      kind: "struct", dims: [1, 2], fields: ["x", "y"],
      items: [{ x: num([[1]]), y: str("one") }, { x: num([[2]]), y: str("two") }],
    };
    expect(readMat(matFile(encode("s", value))).s).toEqual(value);
  });

  it("reads a struct with no fields", () => {
    const value: MatValue = { kind: "struct", dims: [1, 1], fields: [], items: [{}] };
    const el = matrixElement({ cls: MX.STRUCT, dims: [1, 1], name: "s", body: [smallElement(MI.INT32, typed(MI.INT32, [1])), element(MI.INT8, new Uint8Array(0))] });
    expect(readMat(matFile(el)).s).toEqual(value);
  });

  it("keeps a field or variable called __proto__ as data", () => {
    const value = struct({ ["__proto__"]: num([[1]]) });
    const v = readMat(matFile(encode("s", value))).s;
    expect(v.kind === "struct" && Object.keys(v.items[0])).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });
});

describe("opaque values", () => {
  it("skips function handles, objects and MCOS opaque values by their byte count", () => {
    const fh = matrixElement({ cls: MX.FUNCTION, dims: [1, 1], name: "fh", body: [element(MI.UINT8, ascii("whatever is inside"))] });
    const obj = matrixElement({
      cls: MX.OBJECT, dims: [1, 1], name: "ob",
      body: [element(MI.INT8, ascii("myclass")), smallElement(MI.INT32, typed(MI.INT32, [8])), element(MI.INT8, ascii("field\0\0\0")), doubleMatrix("", [[1]])],
    });
    // MCOS layout: flags, name, type system, class name, data.
    const mcos = element(MI.MATRIX, concat([
      element(MI.UINT32, typed(MI.UINT32, [MX.OPAQUE, 0])),
      element(MI.INT8, ascii("tbl")), element(MI.INT8, ascii("MCOS")), element(MI.INT8, ascii("table")),
      doubleMatrix("", [[1, 2, 3]]),
    ]));
    const vars = readMat(matFile(fh, obj, mcos, doubleMatrix("after", [[42]])));
    expect(vars.fh).toEqual({ kind: "opaque", cls: "function_handle" });
    expect(vars.ob).toEqual({ kind: "opaque", cls: "myclass" });
    expect(vars.tbl).toEqual({ kind: "opaque", cls: "opaque" });
    expect(vars.after).toEqual(num([[42]]));
  });

  it("ignores an unnamed top-level array (MATLAB's subsystem data)", () => {
    const vars = readMat(matFile(doubleMatrix("", [[1]]), doubleMatrix("x", [[2]])));
    expect(Object.keys(vars)).toEqual(["x"]);
  });
});

describe("compressed elements", () => {
  it("inflates miCOMPRESSED (no padding after it) beside plain elements", () => {
    const value = struct({ a: num([[1, 2, 3]]), s: str("LFP") });
    const bytes = matFile(compressed(encode("DCM", value)), doubleMatrix("x", [[5]]), compressed(doubleMatrix("y", [[6]])));
    const vars = readMat(bytes);
    expect(vars.DCM).toEqual(value);
    expect(vars.x).toEqual(num([[5]]));
    expect(vars.y).toEqual(num([[6]]));
  });

  it("gives the same result as the uncompressed file", () => {
    const value = struct({ c: cell([complexArray([2, 1], [1, 2], [3, 4]), sparse([[0, 1.5]])]), t: str("x") });
    const plain = readMat(matFile(encode("v", value)));
    const packed = readMat(matFile(compressed(encode("v", value))));
    expect(packed).toEqual(plain);
  });

  it("a truncated compressed stream is mat-corrupt", () => {
    const z = zlibSync(doubleMatrix("x", [[1, 2, 3, 4]]));
    expect(codeOf(() => readMat(matFile(element(MI.COMPRESSED, z.slice(0, z.length - 6)))))).toBe("mat-corrupt");
  });
});

describe("package boundaries", () => {
  it("src/target/mat imports only fflate, local files and contract types; no Node built-ins", () => {
    const sources = import.meta.glob("./*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const files = Object.entries(sources).filter(([path]) => !path.endsWith(".test.ts") && !path.endsWith("testkit.ts"));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const [path, src] of files) {
      const specs = [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
      for (const spec of specs) {
        const ok = spec === "fflate" || spec.startsWith("./") || spec === "../../contracts";
        expect(ok, `${path} imports ${spec}`).toBe(true);
      }
      expect(src.includes("node:"), `${path} mentions node:`).toBe(false);
    }
  });
});
