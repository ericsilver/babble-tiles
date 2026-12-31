// IL of named types read straight from a managed DLL file, without loading the assembly. Needed for
// the game's own mscorlib (System.Random and friends), which .NET Framework cannot load beside its own.
// Reads the file only.
//
//   RawIL.exe <assembly.dll> <Namespace.Type> [...]     fields, then the IL of every method of each type
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection.Emit;
using System.Text;

static class RawIL
{
    static byte[] B;
    static int strings, us, blob, tables;            // file offsets of the heaps and of the first table row
    static bool wideS, wideG, wideB;
    static int[] rows = new int[64], rowSize = new int[64], tableAt = new int[64];
    static uint U16(int p) { return BitConverter.ToUInt16(B, p); }
    static uint U32(int p) { return BitConverter.ToUInt32(B, p); }
    static List<int[]> sections = new List<int[]>();  // virtual address, virtual size, raw pointer
    static int Off(uint rva) { foreach (int[] s in sections) if (rva >= s[0] && rva < s[0] + Math.Max(s[1], 1)) return (int)(rva - s[0] + s[2]); throw new Exception("rva " + rva.ToString("x")); }
    static string Str(int idx) { int p = strings + idx, e = p; while (B[e] != 0) e++; return Encoding.UTF8.GetString(B, p, e - p); }

    // column kinds: 2, 4 = fixed bytes; 'S','G','B' heaps; 100+t = index into table t; 200+c = coded index c
    static readonly int[][] Coded = {
        new[] { 2, 2, 1, 27 },                         // 0 TypeDefOrRef
        new[] { 2, 4, 8, 23 },                         // 1 HasConstant
        new[] { 5, 6, 4, 1, 2, 8, 9, 10, 0, 14, 23, 20, 17, 26, 27, 32, 35, 38, 39, 40, 42, 44, 43 }, // 2 HasCustomAttribute
        new[] { 1, 4, 8 },                             // 3 HasFieldMarshal
        new[] { 2, 2, 6, 32 },                         // 4 HasDeclSecurity
        new[] { 3, 2, 1, 26, 6, 27 },                  // 5 MemberRefParent
        new[] { 1, 20, 23 },                           // 6 HasSemantics
        new[] { 1, 6, 10 },                            // 7 MethodDefOrRef
        new[] { 1, 4, 6 },                             // 8 MemberForwarded
        new[] { 2, 38, 35, 39 },                       // 9 Implementation
        new[] { 3, 63, 63, 6, 10, 63 },                // 10 CustomAttributeType
        new[] { 2, 0, 26, 35, 1 },                     // 11 ResolutionScope
        new[] { 1, 2, 6 },                             // 12 TypeOrMethodDef
    };
    static readonly int[][] Schema = {
        new int[] { 2, 'S', 'G', 'G', 'G' },               // 00 Module
        new int[] { 211, 'S', 'S' },                       // 01 TypeRef
        new int[] { 4, 'S', 'S', 200, 104, 106 },          // 02 TypeDef
        new int[] { 104 },                                 // 03 FieldPtr
        new int[] { 2, 'S', 'B' },                         // 04 Field
        new int[] { 106 },                                 // 05 MethodPtr
        new int[] { 4, 2, 2, 'S', 'B', 108 },              // 06 MethodDef
        new int[] { 108 },                                 // 07 ParamPtr
        new int[] { 2, 2, 'S' },                           // 08 Param
        new int[] { 102, 200 },                            // 09 InterfaceImpl
        new int[] { 205, 'S', 'B' },                       // 0A MemberRef
        new int[] { 2, 201, 'B' },                         // 0B Constant
        new int[] { 202, 210, 'B' },                       // 0C CustomAttribute
        new int[] { 203, 'B' },                            // 0D FieldMarshal
        new int[] { 2, 204, 'B' },                         // 0E DeclSecurity
        new int[] { 2, 4, 102 },                           // 0F ClassLayout
        new int[] { 4, 104 },                              // 10 FieldLayout
        new int[] { 'B' },                                 // 11 StandAloneSig
        new int[] { 102, 120 },                            // 12 EventMap
        new int[] { 120 },                                 // 13 EventPtr
        new int[] { 2, 'S', 200 },                         // 14 Event
        new int[] { 102, 123 },                            // 15 PropertyMap
        new int[] { 123 },                                 // 16 PropertyPtr
        new int[] { 2, 'S', 'B' },                         // 17 Property
        new int[] { 2, 106, 206 },                         // 18 MethodSemantics
        new int[] { 102, 207, 207 },                       // 19 MethodImpl
        new int[] { 'S' },                                 // 1A ModuleRef
        new int[] { 'B' },                                 // 1B TypeSpec
    };
    static int ColSize(int k)
    {
        if (k == 2 || k == 4) return k;
        if (k == 'S') return wideS ? 4 : 2;
        if (k == 'G') return wideG ? 4 : 2;
        if (k == 'B') return wideB ? 4 : 2;
        if (k >= 200) { int[] c = Coded[k - 200]; int max = 0; for (int i = 1; i < c.Length; i++) max = Math.Max(max, rows[c[i]]); return max < (1 << (16 - c[0])) ? 2 : 4; }
        return rows[k - 100] < 65536 ? 2 : 4;
    }
    static uint Col(int table, int row, int col)   // row is 1-based
    {
        int p = tableAt[table] + (row - 1) * rowSize[table];
        for (int i = 0; i < col; i++) p += ColSize(Schema[table][i]);
        return ColSize(Schema[table][col]) == 2 ? U16(p) : U32(p);
    }
    static string TypeName(int table, int row)
    {
        if (table == 1) { string ns = Str((int)Col(1, row, 2)); return (ns.Length > 0 ? ns + "." : "") + Str((int)Col(1, row, 1)); }
        if (table == 2) { string ns = Str((int)Col(2, row, 2)); return (ns.Length > 0 ? ns + "." : "") + Str((int)Col(2, row, 1)); }
        return "spec#" + row;
    }
    static int OwnerOf(int listCol, int member)       // the TypeDef row whose field (col 4) or method (col 5) list holds the member row
    {
        int lo = 1, hi = rows[2];
        while (lo < hi) { int mid = (lo + hi + 1) / 2; if (Col(2, mid, listCol) <= member) lo = mid; else hi = mid - 1; }
        return lo;
    }
    static string Token(uint tok)
    {
        int t = (int)(tok >> 24), r = (int)(tok & 0xFFFFFF);
        try
        {
            if (t == 0x70)
            {
                int p = us + r, len = B[p];
                if ((len & 0x80) == 0) p += 1; else if ((len & 0x40) == 0) { len = ((len & 0x3F) << 8) | B[p + 1]; p += 2; } else { len = ((len & 0x1F) << 24) | (B[p + 1] << 16) | (B[p + 2] << 8) | B[p + 3]; p += 4; }
                return "\"" + Encoding.Unicode.GetString(B, p, Math.Max(0, len - 1)) + "\"";
            }
            if (t == 1 || t == 2) return TypeName(t, r);
            if (t == 4) return TypeName(2, OwnerOf(4, r)) + "::" + Str((int)Col(4, r, 1));
            if (t == 6) return TypeName(2, OwnerOf(5, r)) + "::" + Str((int)Col(6, r, 3)) + "()";
            if (t == 0x0A)
            {
                uint c = Col(0x0A, r, 0); int tag = (int)(c & 7), row = (int)(c >> 3);
                string owner = tag == 0 ? TypeName(2, row) : tag == 1 ? TypeName(1, row) : tag == 3 ? TypeName(2, OwnerOf(5, row)) : "spec#" + row;
                return owner + "::" + Str((int)Col(0x0A, r, 1));
            }
        }
        catch (Exception) { }
        return "tok:" + tok.ToString("x8");
    }

    static readonly Dictionary<short, OpCode> Ops = typeof(OpCodes).GetFields().Select(f => (OpCode)f.GetValue(null)).ToDictionary(o => o.Value, o => o);
    static void Disasm(int at, StringBuilder o)
    {
        int codeAt, size; byte b0 = B[at];
        if ((b0 & 3) == 2) { size = b0 >> 2; codeAt = at + 1; }
        else { uint fl = U16(at); size = (int)U32(at + 4); codeAt = at + (int)(fl >> 12) * 4; }
        int p = codeAt, end = codeAt + size;
        while (p < end)
        {
            int a = p - codeAt; short code = B[p++];
            if (code == 0xFE) code = unchecked((short)(0xFE00 | B[p++]));
            OpCode op; if (!Ops.TryGetValue(code, out op)) { o.AppendLine(a.ToString("x4") + " ??"); continue; }
            string arg = "";
            switch (op.OperandType)
            {
                case OperandType.InlineNone: break;
                case OperandType.ShortInlineBrTarget: arg = (p + 1 - codeAt + (sbyte)B[p]).ToString("x4"); p += 1; break;
                case OperandType.ShortInlineI: arg = ((sbyte)B[p]).ToString(); p += 1; break;
                case OperandType.ShortInlineVar: arg = B[p].ToString(); p += 1; break;
                case OperandType.InlineVar: arg = U16(p).ToString(); p += 2; break;
                case OperandType.InlineBrTarget: arg = (p + 4 - codeAt + BitConverter.ToInt32(B, p)).ToString("x4"); p += 4; break;
                case OperandType.InlineI: arg = BitConverter.ToInt32(B, p).ToString(); p += 4; break;
                case OperandType.InlineI8: arg = BitConverter.ToInt64(B, p).ToString(); p += 8; break;
                case OperandType.ShortInlineR: arg = BitConverter.ToSingle(B, p).ToString("R"); p += 4; break;
                case OperandType.InlineR: arg = BitConverter.ToDouble(B, p).ToString("R"); p += 8; break;
                case OperandType.InlineSwitch: { int n = BitConverter.ToInt32(B, p); p += 4; int baseAt = p + 4 * n - codeAt; var t = new List<string>(); for (int i = 0; i < n; i++) { t.Add((baseAt + BitConverter.ToInt32(B, p)).ToString("x4")); p += 4; } arg = string.Join(",", t); break; }
                default: arg = Token(U32(p)); p += 4; break;
            }
            o.AppendLine(a.ToString("x4") + " " + op.Name + (arg.Length > 0 ? " " + arg : ""));
        }
    }

    static int Main(string[] a)
    {
        B = File.ReadAllBytes(a[0]);
        int pe = (int)U32(0x3C), nSec = (int)U16(pe + 6), optSize = (int)U16(pe + 20), opt = pe + 24;
        bool pe32plus = U16(opt) == 0x20B;
        int secAt = opt + optSize;
        for (int i = 0; i < nSec; i++) { int s = secAt + i * 40; sections.Add(new[] { (int)U32(s + 12), (int)U32(s + 8), (int)U32(s + 20) }); }
        int dataDir = opt + (pe32plus ? 112 : 96), cli = Off(U32(dataDir + 14 * 8)), meta = Off(U32(cli + 8));
        int verLen = (int)U32(meta + 12), p = meta + 16 + verLen, nStreams = (int)U16(p + 2); p += 4;
        for (int i = 0; i < nStreams; i++)
        {
            int off = (int)U32(p), e = p + 8; while (B[e] != 0) e++;
            string name = Encoding.ASCII.GetString(B, p + 8, e - p - 8);
            if (name == "#~" || name == "#-") tables = meta + off; else if (name == "#Strings") strings = meta + off; else if (name == "#US") us = meta + off; else if (name == "#Blob") blob = meta + off;
            p = (e + 4) & ~3;
        }
        byte heap = B[tables + 6]; wideS = (heap & 1) != 0; wideG = (heap & 2) != 0; wideB = (heap & 4) != 0;
        ulong valid = BitConverter.ToUInt64(B, tables + 8);
        p = tables + 24;
        for (int t = 0; t < 64; t++) if ((valid >> t & 1) != 0) { rows[t] = (int)U32(p); p += 4; }
        for (int t = 0; t < Schema.Length; t++) { tableAt[t] = p; rowSize[t] = Schema[t].Sum(k => ColSize(k)); p += rowSize[t] * rows[t]; }

        var o = new StringBuilder();
        foreach (string want in a.Skip(1))
        {
            for (int r = 1; r <= rows[2]; r++)
            {
                if (TypeName(2, r) != want) continue;
                o.AppendLine("######## " + want);
                int f0 = (int)Col(2, r, 4), f1 = r < rows[2] ? (int)Col(2, r + 1, 4) : rows[4] + 1;
                for (int f = f0; f < f1; f++) o.AppendLine("  field " + ((Col(4, f, 0) & 0x10) != 0 ? "static " : "") + Str((int)Col(4, f, 1)) + ((Col(4, f, 0) & 0x40) != 0 ? " (literal)" : ""));
                int m0 = (int)Col(2, r, 5), m1 = r < rows[2] ? (int)Col(2, r + 1, 5) : rows[6] + 1;
                for (int m = m0; m < m1; m++)
                {
                    uint rva = Col(6, m, 0);
                    int p0 = (int)Col(6, m, 5), p1 = m < rows[6] ? (int)Col(6, m + 1, 5) : rows[8] + 1;
                    var ps = new List<string>(); for (int q = p0; q < p1; q++) if (Col(8, q, 1) > 0) ps.Add(Str((int)Col(8, q, 2)));
                    o.AppendLine("==== " + ((Col(6, m, 2) & 0x10) != 0 ? "static " : "") + want + "::" + Str((int)Col(6, m, 3)) + "(" + string.Join(", ", ps) + ")");
                    if (rva != 0) Disasm(Off(rva), o);
                }
            }
        }
        Console.Write(o.ToString());
        return 0;
    }
}
