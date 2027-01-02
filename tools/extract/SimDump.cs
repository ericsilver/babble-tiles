// Test vectors and data for docs/sim.js, produced by running the installed game's own code offline:
// the level seed, tile draws (starting hand, refill, reroll, rack upgrade, shuffle, scramble), relic
// decks and offers, crystal letter-upgrade cards, hint candidates and tags, and word mastery (stat
// bonus and the three goals of every level word). Reads the game folder only.
//
//   SimDump.exe <managedDir> <gameDataDir> <repoRoot> [section ...]
//     managedDir   build\managed (copies of the game's managed DLLs, as made by extract.ps1)
//     gameDataDir  ...\Towers of Babble\TowersOfBabble_Data
//     sections     data random seeds decks hands draws offers cards tags hints apply quests goals sem   (default: all)
//   -> <repoRoot>\build\check\sim_*.tsv     vectors read by tools\test_sim.js
//   -> <repoRoot>\build\check\sem_fraction.tsv   the game's semantic bonus for a sample of buildings, read by tools\test_semantic.js
//   -> <repoRoot>\docs\data\sim.json        relic list, costs, buff table, exact curse chances
//   -> <repoRoot>\docs\data\mastery.txt     the three mastery goal levels of every level word
//
// What cannot run outside Unity is set up here instead of by the game's loaders, from the same files:
//   UnitDatabase.Load (JsonUtility, streamingAssetsPath)  -> units.json parsed here, same adjustments
//   Balance.EnsureLoaded                                  -> balance.json parsed here
//   SemanticDB.Load (Resources)                           -> "semantic_vectors" and "semantic_vectors_bare" cut out of resources.assets
//   SemanticBuffs.EnsurePairs (Resources)                 -> "semantic_pairs" cut out of resources.assets, split as the game splits it
//   CursedWords                                           -> cursed_words.txt
// Three places in the game's code cannot be compiled or run by .NET Framework. They are changed in the
// copy of the assembly held in memory (PatchAssembly); the file on disk is not touched.
// Compiled with the C# 5 compiler that ships with Windows.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.Serialization;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

static class SimDump
{
    const BindingFlags F = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance;
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static Assembly game;
    static string managed, dataDir, sa, root, checkDir, docsData;
    static Type T(string n) { return game.GetType("SticksAndStones." + n, true); }
    static Exception Inner(Exception e) { while (e.InnerException != null) e = e.InnerException; return e; }
    static FieldInfo Fi(Type t, string n) { FieldInfo f = t.GetField(n, F); if (f == null) throw new Exception(t.Name + " has no field " + n); return f; }
    static object Get(Type t, object o, string n) { return Fi(t, n).GetValue(o); }
    static void Set(Type t, object o, string n, object v)
    {
        FieldInfo f = Fi(t, n); Type ft = f.FieldType;
        if (v != null && ft.IsEnum && !(v.GetType().IsEnum)) v = Enum.ToObject(ft, Convert.ToInt32(v));
        else if (v != null && ft == typeof(bool) && !(v is bool)) v = Convert.ToInt32(v) != 0;
        else if (v != null && ft == typeof(char) && !(v is char)) v = Convert.ToChar(v);
        else if (v != null && ft == typeof(float) && !(v is float)) v = Convert.ToSingle(v, Inv);
        f.SetValue(o, v);
    }
    static MethodInfo Mi(Type t, string n, int args = -1)
    {
        MethodInfo[] ms = t.GetMethods(F).Where(m => m.Name == n && (args < 0 || m.GetParameters().Length == args)).ToArray();
        if (ms.Length != 1) throw new Exception(t.Name + "." + n + ": " + ms.Length + " matches");
        return ms[0];
    }
    /// <summary>Invoke; a native call at the tail of a game method throws, which is expected where noted.</summary>
    static object Call(MethodInfo m, object o, params object[] a) { try { return m.Invoke(o, a); } catch (TargetInvocationException e) { throw Inner(e); } }
    static readonly Dictionary<string, int> tails = new Dictionary<string, int>();
    static bool CallTail(MethodInfo m, object o, params object[] a)
    {
        try { m.Invoke(o, a); return true; }
        catch (TargetInvocationException e)
        {
            Exception x = Inner(e);
            // An extern Unity method called outside Unity: "ECall methods must be packaged into a system module".
            bool native = x is System.Security.SecurityException || (x is TypeLoadException && x.Message.Contains("ReadOnlySpan")) || (x is TypeInitializationException && Inner(x) != x);
            if (!native) throw x;
            string where = (x.StackTrace ?? "").Split('\n')[0].Trim(); int sp = where.IndexOf('('); if (sp > 0) where = where.Substring(0, sp);
            string key = m.Name + " stopped " + where + " [" + x.GetType().Name + ": " + x.Message.Split('\n')[0].Trim() + "]"; int c; tails.TryGetValue(key, out c); tails[key] = c + 1;
            return false;
        }
    }
    static void ReportTails() { foreach (var kv in tails) Console.WriteLine("    (" + kv.Value + " x " + kv.Key + ")"); tails.Clear(); }
    static string Bits(float v) { return BitConverter.ToUInt32(BitConverter.GetBytes(v), 0).ToString("x8"); }
    static string Rs(float v) { return v.ToString("R", Inv); }
    static StreamWriter Open(string name) { var w = new StreamWriter(Path.Combine(checkDir, name), false, new UTF8Encoding(false)); w.NewLine = "\n"; return w; }

    // ---------------------------------------------------------------- tiny JSON reader (numbers stay text)
    sealed class Num { public string T; }
    sealed class J
    {
        string s; int p;
        public static object Parse(string text) { var j = new J(); j.s = text; return j.Val(); }
        void Ws() { while (p < s.Length && s[p] <= ' ') p++; }
        object Val()
        {
            Ws(); char c = s[p];
            if (c == '{')
            {
                p++; var d = new Dictionary<string, object>(); Ws();
                if (s[p] == '}') { p++; return d; }
                while (true) { Ws(); string k = Str(); Ws(); p++; d[k] = Val(); Ws(); if (s[p++] == '}') break; }
                return d;
            }
            if (c == '[')
            {
                p++; var l = new List<object>(); Ws();
                if (s[p] == ']') { p++; return l; }
                while (true) { l.Add(Val()); Ws(); if (s[p++] == ']') break; }
                return l;
            }
            if (c == '"') return Str();
            if (c == 't') { p += 4; return true; }
            if (c == 'f') { p += 5; return false; }
            if (c == 'n') { p += 4; return null; }
            int a = p; while (p < s.Length && "+-0123456789.eE".IndexOf(s[p]) >= 0) p++;
            var n = new Num(); n.T = s.Substring(a, p - a); return n;
        }
        string Str()
        {
            p++; var sb = new StringBuilder();
            while (s[p] != '"')
            {
                char c = s[p++];
                if (c != '\\') { sb.Append(c); continue; }
                char e = s[p++];
                if (e == 'n') sb.Append('\n'); else if (e == 't') sb.Append('\t'); else if (e == 'r') sb.Append('\r'); else if (e == 'b') sb.Append('\b'); else if (e == 'f') sb.Append('\f');
                else if (e == 'u') { sb.Append((char)Convert.ToInt32(s.Substring(p, 4), 16)); p += 4; }
                else sb.Append(e);
            }
            p++; return sb.ToString();
        }
    }
    static object Make(Type t, object json)
    {
        if (json == null) return null;
        if (t == typeof(string)) return (string)json;
        if (t == typeof(float)) return float.Parse(((Num)json).T, Inv);
        if (t == typeof(int)) return (int)double.Parse(((Num)json).T, Inv);
        if (t == typeof(bool)) return (bool)json;
        if (t.IsArray)
        {
            var l = (List<object>)json; Type et = t.GetElementType(); Array a = Array.CreateInstance(et, l.Count);
            for (int i = 0; i < l.Count; i++) a.SetValue(Make(et, l[i]), i);
            return a;
        }
        object o = Activator.CreateInstance(t, true);
        foreach (var kv in (Dictionary<string, object>)json) { FieldInfo f = t.GetField(kv.Key, F); if (f != null) f.SetValue(o, Make(f.FieldType, kv.Value)); }
        return o;
    }
    static string Js(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s) { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c == '\n') sb.Append("\\n"); else if (c < ' ' || c > '~') sb.Append("\\u").Append(((int)c).ToString("x4")); else sb.Append(c); }
        return sb.Append('"').ToString();
    }

    // ---------------------------------------------------------------- game types and members
    static Type lmT, ctxT, gcT, rackT, storeT, relicsT, relicDefT, lbT, udbT, udefT, cwT, wmT, semT, vsT, talT, dlT, hintT, escT, balT, lettersT, diffT, buffT;
    static MethodInfo stableSeed, lmFor;
    static IDictionary byWord;                    // word -> UnitDef, the game's dictionary
    static List<string[]> levels = new List<string[]>();  // build\extract\levels.tsv rows
    static Dictionary<string, string[]> levelRow = new Dictionary<string, string[]>();
    static string[] siteWords; static char[] siteKinds;   // docs\data\words.txt

    // a small repeatable generator for choosing test cases (not the game's); each section restarts it
    static uint lcg = 12345;
    static int Pick(int n) { lcg = lcg * 1664525u + 1013904223u; return (int)((lcg >> 8) % (uint)n); }

    // ---------------------------------------------------------------- changes to the copy of the assembly held in memory
    // A reader for just enough of the metadata (ECMA-335 II.22-24) to find where a method's IL starts in the file.
    sealed class Meta
    {
        readonly byte[] B; readonly int strings; readonly bool wideS, wideG, wideB;
        readonly int[] rows = new int[64], size = new int[64], at = new int[64];
        readonly List<int[]> sections = new List<int[]>();
        static readonly int[][] Coded = { new[] { 2, 2, 1, 27 }, new[] { 2, 0, 26, 35, 1 }, new[] { 3, 2, 1, 26, 6, 27 } };   // TypeDefOrRef, ResolutionScope, MemberRefParent
        // 2, 4 = bytes; 'S','G','B' = heaps; 100+t = row of table t; 200+c = coded index c
        static readonly int[][] Schema = { new int[] { 2, 'S', 'G', 'G', 'G' }, new int[] { 201, 'S', 'S' }, new int[] { 4, 'S', 'S', 200, 104, 106 }, new int[] { 104 }, new int[] { 2, 'S', 'B' }, new int[] { 106 }, new int[] { 4, 2, 2, 'S', 'B', 108 } };
        uint U16(int p) { return BitConverter.ToUInt16(B, p); }
        uint U32(int p) { return BitConverter.ToUInt32(B, p); }
        int Off(uint rva) { foreach (int[] s in sections) if (rva >= s[0] && rva < s[0] + Math.Max(s[1], 1)) return (int)(rva - s[0] + s[2]); throw new Exception("rva"); }
        string Str(int i) { int p = strings + i, e = p; while (B[e] != 0) e++; return Encoding.UTF8.GetString(B, p, e - p); }
        int Col(int k)
        {
            if (k == 2 || k == 4) return k;
            if (k == 'S') return wideS ? 4 : 2; if (k == 'G') return wideG ? 4 : 2; if (k == 'B') return wideB ? 4 : 2;
            if (k >= 200) { int[] c = Coded[k - 200]; int max = 0; for (int i = 1; i < c.Length; i++) max = Math.Max(max, rows[c[i]]); return max < (1 << (16 - c[0])) ? 2 : 4; }
            return rows[k - 100] < 65536 ? 2 : 4;
        }
        uint Cell(int table, int row, int col) { int p = at[table] + (row - 1) * size[table]; for (int i = 0; i < col; i++) p += Col(Schema[table][i]); return Col(Schema[table][col]) == 2 ? U16(p) : U32(p); }
        public Meta(byte[] b)
        {
            B = b;
            int pe = (int)U32(0x3C), nSec = (int)U16(pe + 6), opt = pe + 24, secAt = opt + (int)U16(pe + 20);
            for (int i = 0; i < nSec; i++) { int s = secAt + i * 40; sections.Add(new[] { (int)U32(s + 12), (int)U32(s + 8), (int)U32(s + 20) }); }
            int dir = opt + (U16(opt) == 0x20B ? 112 : 96), cli = Off(U32(dir + 14 * 8)), meta = Off(U32(cli + 8));
            int p = meta + 16 + (int)U32(meta + 12), nStreams = (int)U16(p + 2), tables = 0; p += 4;
            for (int i = 0; i < nStreams; i++)
            {
                int off = (int)U32(p), e = p + 8; while (B[e] != 0) e++;
                string name = Encoding.ASCII.GetString(B, p + 8, e - p - 8);
                if (name == "#~") tables = meta + off; else if (name == "#Strings") strings = meta + off;
                p = (e + 4) & ~3;
            }
            byte heap = B[tables + 6]; wideS = (heap & 1) != 0; wideG = (heap & 2) != 0; wideB = (heap & 4) != 0;
            ulong valid = BitConverter.ToUInt64(B, tables + 8); p = tables + 24;
            for (int t = 0; t < 64; t++) if ((valid >> t & 1) != 0) { rows[t] = (int)U32(p); p += 4; }
            for (int t = 0; t < Schema.Length; t++) { at[t] = p; size[t] = Schema[t].Sum(k => Col(k)); p += size[t] * rows[t]; }
        }
        /// <summary>Metadata token of a field (table 4), for writing "ldsfld" into a patched method.</summary>
        public uint FieldToken(string type, string field)
        {
            for (int r = 1; r <= rows[2]; r++)
            {
                string ns = Str((int)Cell(2, r, 2)), full = (ns.Length > 0 ? ns + "." : "") + Str((int)Cell(2, r, 1));
                if (full != type) continue;
                int f0 = (int)Cell(2, r, 4), f1 = r < rows[2] ? (int)Cell(2, r + 1, 4) : rows[4] + 1;
                for (int f = f0; f < f1; f++) if (Str((int)Cell(4, f, 1)) == field) return 0x04000000u | (uint)f;
            }
            throw new Exception(type + "::" + field + " not found; the game code has changed");
        }
        /// <summary>File offset of the first IL byte of the one method with this name in this type, and its length.</summary>
        public int Il(string type, string method, out int length)
        {
            int found = -1; length = 0;
            for (int r = 1; r <= rows[2]; r++)
            {
                string ns = Str((int)Cell(2, r, 2)), full = (ns.Length > 0 ? ns + "." : "") + Str((int)Cell(2, r, 1));
                if (full != type) continue;
                int m0 = (int)Cell(2, r, 5), m1 = r < rows[2] ? (int)Cell(2, r + 1, 5) : rows[6] + 1;
                for (int m = m0; m < m1; m++)
                {
                    if (Str((int)Cell(6, m, 3)) != method) continue;
                    if (found >= 0) throw new Exception(type + "::" + method + " is overloaded");
                    int h = Off(Cell(6, m, 0));
                    if ((B[h] & 3) == 2) { found = h + 1; length = B[h] >> 2; } else { found = h + (int)(U16(h) >> 12) * 4; length = (int)U32(h + 4); }
                }
            }
            if (found < 0) throw new Exception(type + "::" + method + " not found; the game code has changed");
            return found;
        }
    }
    static void PatchAssembly(byte[] b)
    {
        var meta = new Meta(b); int len;
        // GameController's static constructor: ldstr "Towers.Tick"; newobj ProfilerMarker..ctor(string); stsfld MkTowers  ->  nothing.
        int il = meta.Il("SticksAndStones.Game.GameController", ".cctor", out len), at = -1;
        for (int i = il; i + 15 <= il + len; i++)
            if (b[i] == 0x72 && b[i + 4] == 0x70 && b[i + 5] == 0x73 && b[i + 9] == 0x0A && b[i + 10] == 0x80 && b[i + 14] == 0x04) { if (at >= 0) throw new Exception("GameController..cctor has changed"); at = i; }
        if (at < 0) throw new Exception("GameController..cctor has changed; ProfilerMarker not found");
        for (int k = 0; k < 15; k++) b[at + k] = 0;
        // Talents.Ensure, WordMastery.Ensure, PlayerRank.Ensure and CommunalTalents.Ensure read the save file with String.Split(char, StringSplitOptions),
        // which .NET Framework lacks, so the methods cannot even be compiled here. SemanticBuffs.EnsurePairs reads its text asset the same way.
        // Their data is set by this program before any call (the early-return path of each), so each becomes a bare "ret".
        // OpenCards and ApplyCard end with "Time.timeScale = x". A method that calls a native Unity method directly cannot be
        // compiled outside Unity, so that last statement (ldc.r4 x; call) is blanked in both.
        foreach (string m in new[] { "OpenCards", "ApplyCard" })
        {
            il = meta.Il("SticksAndStones.Game.GameController", m, out len); at = il + len - 11;
            if (b[at] != 0x22 || b[at + 5] != 0x28 || b[at + 9] != 0x0A || b[at + 10] != 0x2A) throw new Exception("GameController::" + m + " has changed");
            for (int k = 0; k < 10; k++) b[at + k] = 0;
        }
        // Quests.DefinitionWords reads its file through Application.streamingAssetsPath: it becomes "return _definitionWords" (set by this program).
        il = meta.Il("SticksAndStones.Sim.Quests", "get_DefinitionWords", out len);
        if (b[il] != 0x7E || b[il + 5] != 0x3A) throw new Exception("Quests::get_DefinitionWords has changed");   // ldsfld; brtrue <4 bytes>
        b[il + 5] = 0x2A; for (int k = 6; k < 10; k++) b[il + k] = 0;                                              // ldsfld; ret; nop x 4
        // Quests.MapSupply counts the resource nodes on the map (a Unity query). It becomes "return Relics.ScorchedStacks", a static int
        // this program sets to the supply it wants to test with.
        il = meta.Il("SticksAndStones.Sim.Quests", "MapSupply", out len);
        if (len < 6 || b[il] != 0x16 || b[il + 4] != 0x28) throw new Exception("Quests::MapSupply has changed");
        for (int k = 0; k < len; k++) b[il + k] = 0;                                                               // the rest: nops, so the IL still decodes
        b[il] = 0x7E; Array.Copy(BitConverter.GetBytes(meta.FieldToken("SticksAndStones.Sim.Relics", "ScorchedStacks")), 0, b, il + 1, 4); b[il + 5] = 0x2A; b[il + len - 1] = 0x2A;
        foreach (string tm in new[] { "SticksAndStones.Meta.Talents Ensure", "SticksAndStones.Meta.WordMastery Ensure", "SticksAndStones.Meta.PlayerRank Ensure", "SticksAndStones.Meta.CommunalTalents Ensure", "SticksAndStones.Sim.SemanticBuffs EnsurePairs" })
        {
            string t = tm.Split(' ')[0], mn = tm.Split(' ')[1];
            il = meta.Il(t, mn, out len);
            bool guard = b[il] == 0x7E && (b[il + 7] == 0x2A || b[il + 8] == 0x2A);   // ldsfld <data>; (brfalse.s | ldc.i4.0; blt.s); ret
            if (!guard) throw new Exception(t + "::" + mn + " has changed");
            b[il] = 0x2A; for (int k = 1; k < 5; k++) b[il + k] = 0;     // ret, then nops where the field token was, so the IL still decodes
        }
    }

    static int Seed(string word) { return (int)stableSeed.Invoke(null, new object[] { word }); }
    static FieldInfo seedWordF, ctxSeedF, cacheF, cacheWF, hasF, cacheTF;
    /// <summary>Make a level current, with the given LevelMods (or the level's own when null).</summary>
    static object Activate(string word, object lm)
    {
        string up = word.ToUpperInvariant();
        if (lm == null) lm = lmFor.Invoke(null, new object[] { up });
        seedWordF.SetValue(null, up); ctxSeedF.SetValue(null, Seed(up));
        cacheF.SetValue(null, lm); cacheWF.SetValue(null, up); hasF.SetValue(null, true); cacheTF.SetValue(null, false);
        Set(ctxT, null, "Mode", 1); Set(ctxT, null, "TutorialLevel", false);
        return lm;
    }
    static object NewController(int capacity, int rngSeed)
    {
        object gc = FormatterServices.GetUninitializedObject(gcT);
        Set(gcT, gc, "_rack", Activator.CreateInstance(rackT, F, null, new object[] { capacity }, null));
        Set(gcT, gc, "_staging", new List<char>()); Set(gcT, gc, "_stagingSlots", new List<int>());
        Set(gcT, gc, "_letterUses", new Dictionary<char, int>());
        Set(gcT, gc, "seedWords", new string[0]); Set(gcT, gc, "randomSeed", -1);
        Set(gcT, gc, "rackCapacity", 10); Set(gcT, gc, "startingTiles", 10);
        Set(gcT, gc, "_store", Activator.CreateInstance(storeT, true));
        Set(gcT, gc, "_rng", new Random(rngSeed));
        foreach (string a in new[] { "_cardType", "_cardValue", "_cardLetter", "_cardRerolled", "_cardTier", "_cardUpgrade", "_cardOld" })
            Set(gcT, gc, a, Array.CreateInstance(Fi(gcT, a).FieldType.GetElementType(), 3));
        Set(gcT, gc, "_cardDiscarded", Activator.CreateInstance(Fi(gcT, "_cardDiscarded").FieldType));
        return gc;
    }
    static string RackOf(object gc) { object rack = Get(gcT, gc, "_rack"); return new string(((List<char>)Get(rackT, rack, "_tiles")).ToArray()); }
    static void SetRack(object gc, string letters) { var l = (List<char>)Get(rackT, Get(gcT, gc, "_rack"), "_tiles"); l.Clear(); l.AddRange(letters); }
    static string StagingOf(object gc) { return new string(((List<char>)Get(gcT, gc, "_staging")).ToArray()); }
    static readonly FieldInfo rSeedArray = typeof(Random).GetField("SeedArray", F), rInext = typeof(Random).GetField("inext", F), rInextp = typeof(Random).GetField("inextp", F);
    /// <summary>inext, inextp and an FNV-1a hash of the 56 ints of a System.Random.</summary>
    static string RngState(Random r)
    {
        int[] a = (int[])rSeedArray.GetValue(r); uint h = 2166136261u;
        foreach (int v in a) for (int k = 0; k < 4; k++) { h ^= (uint)((v >> (8 * k)) & 255); h *= 16777619u; }
        return rInext.GetValue(r) + "," + rInextp.GetValue(r) + "," + h.ToString("x8");
    }
    static string Mods(object lm)
    {
        var parts = new List<string>();
        foreach (string f in new[] { "CurseLetter", "CurseChance", "OneVowelPerRound", "UniqueRackLetters", "NoOnePointConsonants", "LetterExhaustion", "ScrambleRackOnWord",
                                     "RerollsIncludeStaged", "RerollCostGrowth", "RackSizePenalty", "RackUpgradesHalved", "OneRelicChoice", "NoLetterUpgradeRerolls" })
        {
            object v = Get(lmT, lm, f);
            if (v is bool) { if ((bool)v) parts.Add(f + "=1"); }
            else if (v is char) { if ((char)v != '\0') parts.Add(f + "=" + v); }
            else if (v is float) { if ((float)v != 0f) parts.Add(f + "=" + Bits((float)v)); }
            else if (f == "RerollCostGrowth") { if ((int)v != 2) parts.Add(f + "=" + v); }
            else if ((int)v != 0) parts.Add(f + "=" + v);
        }
        return parts.Count == 0 ? "-" : string.Join(",", parts);
    }

    static int Main(string[] a)
    {
        managed = Path.GetFullPath(a[0]); dataDir = a[1]; sa = Path.Combine(dataDir, "StreamingAssets"); root = Path.GetFullPath(a[2]);
        checkDir = Path.Combine(root, "build", "check"); docsData = Path.Combine(root, "docs", "data");
        Directory.CreateDirectory(checkDir);
        var want = new HashSet<string>(a.Skip(3));
        Func<string, bool> on = s => want.Count == 0 || want.Contains(s) || want.Contains("all");

        byte[] asm = File.ReadAllBytes(Path.Combine(managed, "Assembly-CSharp.dll"));
        PatchAssembly(asm);
        AppDomain.CurrentDomain.AssemblyResolve += (s, e) => { string p = Path.Combine(managed, new AssemblyName(e.Name).Name + ".dll"); return File.Exists(p) ? Assembly.LoadFrom(p) : null; };
        game = Assembly.Load(asm);
        lmT = T("Meta.LevelMods"); ctxT = T("Meta.LevelContext"); gcT = T("Game.GameController"); rackT = T("Build.Rack"); storeT = T("Build.ResourceStore");
        relicsT = T("Sim.Relics"); relicDefT = T("Sim.RelicDef"); lbT = T("Sim.LetterBuffs"); udbT = T("Data.UnitDatabase"); udefT = T("Data.UnitDef"); cwT = T("Data.CursedWords");
        wmT = T("Meta.WordMastery"); semT = T("Data.SemanticDB"); vsT = semT.GetNestedType("VectorSet", F); talT = T("Meta.Talents"); dlT = T("Sim.DraftLock");
        hintT = T("Game.RackHint"); escT = T("Meta.EscapeMenu"); balT = T("Data.Balance"); lettersT = T("Build.Letters"); diffT = T("Meta.Difficulty"); buffT = gcT.GetNestedType("BuffType", F);
        stableSeed = Mi(ctxT, "StableSeed"); lmFor = Mi(lmT, "For");
        seedWordF = Fi(ctxT, "SeedWord"); ctxSeedF = Fi(ctxT, "Seed"); cacheF = Fi(lmT, "_cache"); cacheWF = Fi(lmT, "_cacheWord"); hasF = Fi(lmT, "_has"); cacheTF = Fi(lmT, "_cacheTut");

        Setup();
        if (on("data")) Data();
        if (on("random")) RandomVectors();
        if (on("seeds")) Seeds();
        if (on("decks")) Decks();
        if (on("hands")) Hands();
        if (on("draws")) { Draws(); ReportTails(); }
        if (on("offers")) { Offers(); ReportTails(); }
        if (on("cards")) { Cards(); ReportTails(); }
        if (on("tags")) Tags();
        if (on("hints")) Hints();
        if (on("apply")) Apply();
        if (on("meta")) MetaGains();
        if (on("quests")) Quests();
        if (on("goals")) Goals();
        if (on("sem")) Semantic();
        return 0;
    }

    // ---------------------------------------------------------------- what the game's loaders would have done
    static void Setup()
    {
        // Balance
        var bal = (Dictionary<string, object>)J.Parse(File.ReadAllText(Path.Combine(sa, "balance.json")));
        var cost = new Dictionary<string, float>(); var over = new Dictionary<string, float>();
        foreach (Dictionary<string, object> e in (List<object>)bal["cost"]) cost[(string)e["stat"]] = float.Parse(((Num)e["value"]).T, Inv);
        foreach (Dictionary<string, object> e in (List<object>)bal["buffPerBudget"]) over[(string)e["stat"]] = float.Parse(((Num)e["value"]).T, Inv);
        Set(balT, null, "_cost", cost); Set(balT, null, "_buffOverride", over);
        foreach (var kv in new[] { Tuple.Create("towerDamageBaselineScale", "_towerDamageScale"), Tuple.Create("towerRangeBaselineScale", "_towerRangeScale"), Tuple.Create("harvesterRangeBonusScale", "_harvesterRangeBonusScale") })
        { float v = float.Parse(((Num)bal[kv.Item1]).T, Inv); if (v > 0f) Set(balT, null, kv.Item2, v); }

        // Cursed words
        FieldInfo wf = Fi(cwT, "_words"); object set = Activator.CreateInstance(wf.FieldType); MethodInfo add = wf.FieldType.GetMethod("Add");
        foreach (string w in File.ReadAllLines(Path.Combine(sa, "cursed_words.txt")).Select(x => x.Trim().ToLowerInvariant()).Where(x => x.Length > 0 && x[0] != '#')) add.Invoke(set, new object[] { w });
        wf.SetValue(null, set);

        // UnitDatabase.Load, step for step
        var cat = (Dictionary<string, object>)J.Parse(File.ReadAllText(Path.Combine(sa, "units.json")));
        Array units = (Array)Make(udefT.MakeArrayType(), cat["units"]), defaults = (Array)Make(udefT.MakeArrayType(), cat["defaults"]);
        FieldInfo fKind = Fi(udefT, "kind"), fWord = Fi(udefT, "word"), fDmg = Fi(udefT, "damage"), fRng = Fi(udefT, "range"), fHr = Fi(udefT, "harvestRange");
        float dmgScale = (float)Call(Mi(udbT, "get_DamageScale"), null), rngScale = (float)Call(Mi(udbT, "get_RangeScale"), null), hrScale = (float)Call(Mi(balT, "get_HarvesterRangeBonusScale"), null);
        float towerDmg = 0f, towerRng = 0f, harvRng = 0f;
        foreach (object d in defaults)
        {
            if ((string)fKind.GetValue(d) == "TOWER") { towerDmg = (float)fDmg.GetValue(d); towerRng = (float)fRng.GetValue(d); }
            if ((string)fKind.GetValue(d) == "HARVESTER") harvRng = (float)fHr.GetValue(d);
        }
        float dmgAdd = towerDmg * (dmgScale - 1f), rngAdd = towerRng * (rngScale - 1f);
        var black = new HashSet<string>(File.ReadAllLines(Path.Combine(sa, "blacklist.txt")).Select(x => x.Trim()).Where(x => x.Length > 0 && x[0] != '#').Select(x => x.ToLowerInvariant()));
        Type dictT = Fi(udbT, "_byWord").FieldType;
        byWord = (IDictionary)Activator.CreateInstance(dictT, new object[] { units.Length });
        foreach (object u in units)
        {
            string w0 = (string)fWord.GetValue(u);
            if (string.IsNullOrEmpty(w0)) continue;
            string w = w0.ToLowerInvariant();
            if (black.Contains(w)) continue;
            string k = (string)fKind.GetValue(u);
            if (k == "TOWER") { fDmg.SetValue(u, (float)fDmg.GetValue(u) + dmgAdd); fRng.SetValue(u, (float)fRng.GetValue(u) + rngAdd); }
            else if (k == "HARVESTER") { float hr = (float)fHr.GetValue(u); if (hr > harvRng) fHr.SetValue(u, harvRng + (hr - harvRng) * hrScale); }
            byWord[w] = u;
        }
        Set(udbT, null, "_byWord", byWord);
        IDictionary byKind = (IDictionary)Activator.CreateInstance(Fi(udbT, "_defaultsByKind").FieldType);
        foreach (object d in defaults)
        {
            if ((string)fKind.GetValue(d) == "TOWER") { fDmg.SetValue(d, (float)fDmg.GetValue(d) * dmgScale); fRng.SetValue(d, (float)fRng.GetValue(d) * rngScale); }
            byKind[(string)fKind.GetValue(d)] = d;
        }
        Set(udbT, null, "_defaultsByKind", byKind);

        // Save data: nothing saved. Talents and mastery are set per test.
        Set(T("Meta.SaveFile"), null, "_data", new Dictionary<string, string>());
        Set(talT, null, "_picks", Enumerable.Repeat(-1, ((Array)Get(talT, null, "Rows")).Length).ToArray());
        Set(wmT, null, "_masks", new Dictionary<string, int>());
        Set(T("Meta.PlayerRank"), null, "_rank", 8);     // every talent row unlocked (a row needs rank row + 1)
        Set(T("Meta.CommunalTalents"), null, "_picks", new List<string>());
        try { System.Runtime.CompilerServices.RuntimeHelpers.RunClassConstructor(gcT.TypeHandle); }
        catch (Exception e) { Exception x = Inner(e); throw new Exception("GameController's static constructor still fails: " + x.GetType().Name + ": " + x.Message + " | " + (x.StackTrace ?? "").Split('\n')[0]); }

        foreach (string line in File.ReadLines(Path.Combine(root, "build", "extract", "levels.tsv"))) { string[] p = line.Split('\t'); levels.Add(p); levelRow[p[0]] = p; }
        string[] wl = File.ReadAllLines(Path.Combine(docsData, "words.txt")).Where(x => x.Length > 0).ToArray();
        siteWords = wl.Select(x => x.Substring(0, x.IndexOf(' '))).ToArray(); siteKinds = wl.Select(x => x[x.IndexOf(' ') + 1]).ToArray();
        Console.WriteLine("setup: " + byWord.Count + " units, " + levels.Count + " levels, " + siteWords.Length + " site words");
    }
    static string Field(string[] row, string name) { string pre = name + "="; foreach (string c in row) if (c.StartsWith(pre)) return c.Substring(pre.Length); return null; }
    static int DiffIndex(string[] row) { return (int)Enum.Parse(diffT, Field(row, "Difficulty")); }

    // ---------------------------------------------------------------- data for the page
    static void Data()
    {
        var o = new StringBuilder("{\n");
        o.Append("\"note\": \"Written by tools/extract/SimDump.cs from the installed game. Do not edit.\",\n");
        // relics
        Array all = (Array)Get(relicsT, null, "All");
        MethodInfo fam = Mi(relicsT, "FamilyOf");
        o.Append("\"relics\": [\n");
        for (int i = 0; i < all.Length; i++)
        {
            object r = all.GetValue(i);
            o.Append("  {\"id\": " + Js((string)Get(relicDefT, r, "id")) + ", \"name\": " + Js((string)Get(relicDefT, r, "name")) + ", \"desc\": " + Js((string)Get(relicDefT, r, "desc")) +
                     ", \"family\": " + (int)Call(fam, null, r) + "}" + (i + 1 < all.Length ? "," : "") + "\n");
        }
        o.Append("],\n");
        o.Append("\"relicFamilies\": [" + string.Join(", ", Enum.GetNames(T("Sim.RelicFamily")).Select(Js)) + "],\n");
        o.Append("\"relicBuyCosts\": [" + string.Join(", ", ((int[])Get(relicsT, null, "BuyCosts")).Select(x => x.ToString())) + "],\n");
        o.Append("\"indecisiveSkips\": [" + string.Join(", ", ((string[])Get(relicsT, null, "IndecisiveSkips")).Select(Js)) + "],\n");
        // buffs (letter upgrades)
        MethodInfo bKey = Mi(gcT, "BuffKey"), bCost = Mi(gcT, "CostKey"), bTitle = Mi(gcT, "BuffTitle"), bPer = Mi(gcT, "BuffPerBudget"), bScale = Mi(gcT, "CrystalLetterTypeScale"),
                   bAura = Mi(gcT, "IsAura"), bHarv = Mi(gcT, "IsHarvestLetterType"), bWhole = Mi(gcT, "IsWhole"), bAmt = Mi(gcT, "BuffAmountText");
        o.Append("\"buffs\": [\n");
        Array bts = Enum.GetValues(buffT);
        for (int i = 0; i < bts.Length; i++)
        {
            object t = bts.GetValue(i);
            o.Append("  {\"type\": " + Js(t.ToString()) + ", \"key\": " + Js((string)Call(bKey, null, t)) + ", \"costKey\": " + Js((string)Call(bCost, null, t)) + ", \"title\": " + Js((string)Call(bTitle, null, t)) +
                     ", \"perBudget\": \"" + Bits((float)Call(bPer, null, t)) + "\", \"scale\": \"" + Bits((float)Call(bScale, null, t)) + "\", \"aura\": " + ((bool)Call(bAura, null, t) ? "true" : "false") +
                     ", \"harvest\": " + ((bool)Call(bHarv, null, t) ? "true" : "false") + ", \"whole\": " + ((bool)Call(bWhole, null, t) ? "true" : "false") +
                     ", \"amount\": " + Js(((string)Call(bAmt, null, t, 1.5f)).Replace("1.5", "#")) + "}" + (i + 1 < bts.Length ? "," : "") + "\n");
        }
        o.Append("],\n");
        // hint and tag tables
        o.Append("\"hintCosts\": [" + string.Join(", ", ((int[])Get(hintT, null, "Costs")).Select(x => x.ToString())) + "],\n");
        o.Append("\"hintKindOrder\": [" + string.Join(", ", ((string[])Get(hintT, null, "KindOrder")).Select(Js)) + "],\n");
        o.Append("\"hintResourceTags\": [" + string.Join(", ", ((string[])Get(hintT, null, "ResourceTags")).Select(Js)) + "],\n");
        o.Append("\"tagSpecials\": [" + string.Join(", ", ((string[])Get(escT, null, "Specials")).Select(Js)) + "],\n");
        o.Append("\"tagStats\": [" + string.Join(", ", ((string[])Get(escT, null, "StatTags")).Select(Js)) + "],\n");
        o.Append("\"tagKinds\": [" + string.Join(", ", ((string[])Get(escT, null, "KindTags")).Select(Js)) + "],\n");
        o.Append("\"tagResources\": [" + string.Join(", ", ((string[])Get(escT, null, "ResourceTags")).Select(Js)) + "],\n");
        // kind defaults as the game holds them after loading
        o.Append("\"defaults\": {");
        IDictionary byKind = (IDictionary)Get(udbT, null, "_defaultsByKind");
        var dparts = new List<string>();
        foreach (string k in new[] { "TOWER", "HARVESTER" })
        {
            object d = byKind[k];
            dparts.Add(Js(k) + ": {" + string.Join(", ", new[] { "damage", "range", "attackInterval", "health", "armor", "harvestAmount", "harvestInterval", "harvestRange" }.Select(f => Js(f) + ": " + Rs((float)Get(udefT, d, f)))) + "}");
        }
        o.Append(string.Join(", ", dparts) + "},\n");
        // mastery
        MethodInfo st = Mi(wmT, "ScoreTarget");
        o.Append("\"masteryScoreTargets\": [" + string.Join(", ", Enum.GetValues(diffT).Cast<object>().Select(d => Call(st, null, d).ToString())) + "],\n");
        // exact chance that a drawn tile is replaced, for the levels that have one (float bits)
        o.Append("\"curseChance\": {");
        var cc = new List<string>();
        foreach (string[] row in levels) { string c = Field(row, "CurseChance"); if (c != null) cc.Add(Js(row[0]) + ": \"" + Bits(float.Parse(c, Inv)) + "\""); }
        o.Append(string.Join(", ", cc) + "},\n");
        // constants, for the test to compare with the ones written into sim.js
        var consts = new List<string>();
        Action<Type, string[]> lit = (t, names) => { foreach (string n in names) { FieldInfo f = Fi(t, n); object v = f.IsLiteral ? f.GetRawConstantValue() : f.GetValue(null); consts.Add(Js(t.Name + "." + n) + ": " + (v is string ? Js((string)v) : Convert.ToString(v, Inv))); } };
        lit(dlT, new[] { "RelicStream", "CardStream", "HandStream" });
        lit(relicsT, new[] { "DeckSalt", "GrantSalt", "IndecisiveSalt", "DeterministicLabel" });
        lit(gcT, new[] { "StartHandSalt", "RackMax", "RackStep", "RackPerRow", "RerollRackBase", "CleverRefillsPerTurn", "RackClearWood", "RackClearOre", "RackClearCrystal", "RelicLimit", "MaxWordLetters",
                         "CrystalBudgetBase", "GoldMult", "DiamondMult", "UpgradeOfferAt", "DiamondOfferAt", "GoldStartAt", "UpgradeChanceBase", "UpgradeChanceGrowth", "UpgradeChanceCap",
                         "GoldStartChanceBase", "GoldStartChanceGrowth", "GoldStartChanceCap", "HarvestLetterKeepChance" });
        lit(lmT, new[] { "LetterExhaustionUses", "OnePointConsonants", "VowelSwapChance" });
        lit(lettersT, new[] { "Vowels", "Consonants", "Rare", "TargetVowel", "CheatStrength", "MinVowelP", "MaxVowelP" });
        lit(wmT, new[] { "BonusMult", "GoalCount", "BandK", "ScoreTargetScale", "ProgKey" });
        lit(hintT, new[] { "MaxTags" });
        o.Append("\"consts\": {" + string.Join(", ", consts) + "},\n");
        IDictionary freq = (IDictionary)Get(lettersT, null, "Freq"), val = (IDictionary)Get(lettersT, null, "ScrabbleValue");
        o.Append("\"letterFreq\": {" + string.Join(", ", "ABCDEFGHIJKLMNOPQRSTUVWXYZ".Select(c => "\"" + c + "\": " + freq[c])) + "},\n");
        o.Append("\"letterValue\": {" + string.Join(", ", "ABCDEFGHIJKLMNOPQRSTUVWXYZ".Select(c => "\"" + c + "\": " + val[c])) + "},\n");
        // prices before discount relics: +RACK (wood) and UPGRADE LETTERS (crystal), by number already bought
        MethodInfo scaled = Mi(gcT, "ScaledCost");
        o.Append("\"rackUpgradeCosts\": [" + string.Join(", ", Enumerable.Range(0, 40).Select(l => Call(scaled, null, 25, l + 1).ToString())) + "],\n");
        o.Append("\"crystalDraftCosts\": [" + string.Join(", ", Enumerable.Range(0, 40).Select(l => Call(scaled, null, 4, l + 1).ToString())) + "],\n");
        // rackCapacity and startingTiles as serialized on the GameController of the game's scene (level0); the code's own defaults are 13 and 8
        o.Append("\"rack\": {\"capacity\": " + SceneRack()[0] + ", \"startingTiles\": " + SceneRack()[1] + "},\n");
        o.Append(QuestData());
        o.Append("\"talentRackRows\": [2, 3]\n}\n");
        File.WriteAllText(Path.Combine(docsData, "sim.json"), o.ToString(), new UTF8Encoding(false));
        Console.WriteLine("data: " + all.Length + " relics, " + cc.Count + " curse chances -> docs/data/sim.json (" + o.Length + " bytes)");
    }

    /// <summary>
    /// rackCapacity and startingTiles of the GameController in the scene. The component's serialized fields end
    /// ... rackCapacity, startingTiles, seedWords (count), randomSeed, startingWood, startWithBasics, three strings, startZoom,
    /// showFootprintCells, footprintSquareScale, okCell, badCell; the two colours are found by value and the rest read backwards.
    /// </summary>
    static int[] sceneRack;
    static int[] SceneRack()
    {
        if (sceneRack != null) return sceneRack;
        byte[] b = File.ReadAllBytes(Path.Combine(dataDir, "level0"));
        byte[] bad = new[] { 0.95f, 0.3f, 0.3f, 1f }.SelectMany(v => BitConverter.GetBytes(v)).ToArray();
        var hits = new List<int>();
        for (int i = 0; i + bad.Length <= b.Length; i += 4) { bool ok = true; for (int k = 0; k < bad.Length && ok; k++) ok = b[i + k] == bad[k]; if (ok) hits.Add(i); }
        foreach (int at in hits)
        {
            int p = at - 16 - 4;                               // okCell, footprintSquareScale
            if (BitConverter.ToSingle(b, p) != 1.12f) continue;
            p -= 8;                                            // showFootprintCells, startZoom
            int strings = 0, q = p - 4;                        // three empty strings (a length each) when the scene leaves them blank
            while (strings < 3 && BitConverter.ToInt32(b, q) == 0) { strings++; q -= 4; }
            if (strings != 3) throw new Exception("level0: the starting words of the scene are set; update SceneRack");
            int basics = BitConverter.ToInt32(b, q), wood = BitConverter.ToInt32(b, q - 4), seed = BitConverter.ToInt32(b, q - 8), seedWords = BitConverter.ToInt32(b, q - 12);
            int tiles = BitConverter.ToInt32(b, q - 16), cap = BitConverter.ToInt32(b, q - 20);
            if (seedWords != 0 || seed != -1 || cap < 4 || cap > 45 || tiles < 1 || tiles > 45 || basics < 0 || basics > 1 || wood < 0) throw new Exception("level0: GameController data not as expected");
            sceneRack = new[] { cap, tiles };
            return sceneRack;
        }
        throw new Exception("level0: GameController not found");
    }

    // ---------------------------------------------------------------- System.Random
    static void RandomVectors()
    {
        lcg = 1000003u;
        var seeds = new List<int> { 0, 1, -1, 2, 42, 12345, int.MaxValue, int.MinValue, int.MinValue + 1, -2147483647, 161803398, 161803399, 161803397, 1212239428, 1380273225, 1128354372 };
        for (int i = 0; i < 300; i++) { lcg = lcg * 1664525u + 1013904223u; seeds.Add(unchecked((int)lcg)); }
        int[] bounds = { 1, 2, 5, 26, 97, 1000, 65536, 1 << 30, int.MaxValue };
        using (var w = Open("sim_random.tsv"))
        {
            w.WriteLine("#seed\tops (n = Next(), b<k> = Next(k), d = NextDouble() as bits, r<a>:<b> = Next(a,b))\tstate inext,inextp,hash\tfirst 4 of the seed array after construction");
            foreach (int seed in seeds)
            {
                var r = new Random(seed); var ops = new List<string>();
                int[] arr0 = (int[])((int[])rSeedArray.GetValue(r)).Clone();
                for (int k = 0; k < 60; k++)
                {
                    int kind = k % 6;
                    if (kind == 0) ops.Add("n=" + r.Next());
                    else if (kind == 1) { int b = bounds[(k / 6) % bounds.Length]; ops.Add("b" + b + "=" + r.Next(b)); }
                    else if (kind == 2) ops.Add("d=" + BitConverter.DoubleToInt64Bits(r.NextDouble()).ToString("x16"));
                    else if (kind == 3) { int lo = -5 - k, hi = 7 + 3 * k; ops.Add("r" + lo + ":" + hi + "=" + r.Next(lo, hi)); }
                    else if (kind == 4) ops.Add("r" + int.MinValue + ":" + int.MaxValue + "=" + r.Next(int.MinValue, int.MaxValue));
                    else ops.Add("r-2000000000:2000000000=" + r.Next(-2000000000, 2000000000));
                }
                w.WriteLine(seed + "\t" + string.Join(" ", ops) + "\t" + RngState(r) + "\t" + arr0[1] + "," + arr0[2] + "," + arr0[3] + "," + arr0[55]);
            }
        }
        Console.WriteLine("random: " + seeds.Count + " seeds");
    }

    // ---------------------------------------------------------------- LevelContext.StableSeed
    static void Seeds()
    {
        int n = 0;
        using (var w = Open("sim_seeds.tsv"))
        {
            for (int i = 0; i < siteWords.Length; i += 37) { w.WriteLine(siteWords[i] + "\t" + Seed(siteWords[i])); n++; }
            foreach (string s in new[] { "", "A", "a", "Zz", "MiXeD Case", "co-op", "it's", "ACHALASIA", "achalasia", "x1y2z3", "éclair" }) { w.WriteLine(s + "\t" + Seed(s)); n++; }
        }
        Console.WriteLine("seeds: " + n);
    }

    // ---------------------------------------------------------------- relic decks of the deterministic tier
    static List<string> voidWords;
    static List<string> VoidWords() { if (voidWords == null) voidWords = levels.Where(r => Field(r, "Difficulty") == "Void").Select(r => r[0]).ToList(); return voidWords; }
    static Dictionary<object, int> relicIndex;
    static int RelicIx(object def) { if (relicIndex == null) { relicIndex = new Dictionary<object, int>(); Array all = (Array)Get(relicsT, null, "All"); for (int i = 0; i < all.Length; i++) relicIndex[all.GetValue(i)] = i; } return def == null ? -1 : relicIndex[def]; }
    static string Ixs(IEnumerable list) { return string.Join(",", list.Cast<object>().Select(x => RelicIx(x).ToString())); }
    static void Decks()
    {
        MethodInfo build = Mi(relicsT, "BuildDecks"); int n = 0;
        using (var w = Open("sim_decks.tsv"))
        {
            w.WriteLine("#level\tdeterministic\tdeck\tgrant order\tindecisive order   (indexes into Relics.All)");
            var list = VoidWords().Where((x, i) => i % 20 == 0).ToList();
            list.AddRange(levels.Where((r, i) => i % 4000 == 7).Select(r => r[0]));   // other tiers: no decks
            foreach (string word in list.Distinct())
            {
                Activate(word, null);
                Call(build, null);
                w.WriteLine(word + "\t" + ((bool)Call(Mi(relicsT, "get_Deterministic"), null) ? 1 : 0) + "\t" + Ixs((IEnumerable)Get(relicsT, null, "_deck")) + "\t" + Ixs((IEnumerable)Get(relicsT, null, "_grantOrder")) + "\t" + Ixs((IEnumerable)Get(relicsT, null, "_indecisiveOrder")));
                n++;
            }
        }
        Console.WriteLine("decks: " + n + " levels");
    }

    // ---------------------------------------------------------------- starting hands
    static void Hands()
    {
        lcg = 2000006u;
        MethodInfo deal = Mi(gcT, "DealStartingHand"); int n = 0, nVoid = 0;
        int[] picks = (int[])Get(talT, null, "_picks");
        using (var w = Open("sim_hands.tsv"))
        {
            w.WriteLine("#level\tdifficulty\tdraft seed\track bonus\tcapacity\tmods\ttiles\tround vowel");
            Action<string[], int, int> one = (row, draft, bonus) =>
            {
                object lm = Activate(row[0], null);
                picks[2] = bonus >= 2 ? 0 : -1; picks[3] = bonus >= 4 ? 0 : -1;
                int rackBonus = (int)Call(Mi(talT, "get_RackBonus"), null);
                int cap = 10 + rackBonus - (int)Get(lmT, lm, "RackSizePenalty");
                object gc = NewController(cap, 99);
                Set(dlT, null, "_seed", draft);
                Call(deal, gc);
                char rv = (char)Get(gcT, gc, "_roundVowel");
                w.WriteLine(row[0] + "\t" + DiffIndex(row) + "\t" + draft + "\t" + rackBonus + "\t" + cap + "\t" + Mods(lm) + "\t" + RackOf(gc) + "\t" + (rv == '\0' ? "-" : rv.ToString()));
                n++;
            };
            foreach (string[] row in levels)
            {
                bool isVoid = Field(row, "Difficulty") == "Void";
                bool special = Field(row, "CurseChance") != null || Field(row, "OneVowelPerRound") != null || Field(row, "UniqueRackLetters") != null || Field(row, "NoOnePointConsonants") != null || Field(row, "RackSizePenalty") != null;
                if (isVoid) { one(row, Pick(1 << 30), Pick(3) * 2); nVoid++; }
                else if (special ? Pick(3) == 0 : Pick(40) == 0) { lcg = lcg * 1664525u + 1013904223u; one(row, unchecked((int)lcg), Pick(3) * 2); one(row, -Pick(int.MaxValue), 0); }
            }
            picks[2] = picks[3] = -1;
        }
        Console.WriteLine("hands: " + n + " (" + nVoid + " in the deterministic tier)");
    }

    // ---------------------------------------------------------------- tile draws from a known stream
    static object CustomMods(int k, out string desc)
    {
        object lm = Activator.CreateInstance(lmT);
        // k picks a combination of the mods that touch tile draws
        if ((k & 1) != 0) { Set(lmT, lm, "CurseLetter", "QZJXKVWB"[Pick(8)]); Set(lmT, lm, "CurseChance", 0.05f + Pick(26) * 0.01f); }
        if ((k & 2) != 0) Set(lmT, lm, "OneVowelPerRound", true);
        if ((k & 4) != 0) Set(lmT, lm, "UniqueRackLetters", true);
        if ((k & 8) != 0) Set(lmT, lm, "NoOnePointConsonants", true);
        if ((k & 16) != 0) Set(lmT, lm, "LetterExhaustion", true);
        if ((k & 32) != 0) Set(lmT, lm, "RerollsIncludeStaged", true);
        if ((k & 64) != 0) Set(lmT, lm, "RerollCostGrowth", 4);
        if ((k & 128) != 0) Set(lmT, lm, "RackUpgradesHalved", true);
        desc = Mods(lm);
        return lm;
    }
    static string RandomLetters(int n) { var sb = new StringBuilder(); const string bag = "AAAAAAAAABBCCDDDDEEEEEEEEEEEEFFGGGHHIIIIIIIIIJKLLLLMMNNNNNNOOOOOOOOPPQRRRRRRSSSSTTTTTTUUUUVVWWXYYZ"; for (int i = 0; i < n; i++) sb.Append(bag[Pick(bag.Length)]); return sb.ToString(); }
    static void Draws()
    {
        lcg = 3000009u;
        MethodInfo refill = Mi(gcT, "RefillRack"), reroll = Mi(gcT, "RerollRack"), upgrade = Mi(gcT, "BuyRackUpgrade"), scramble = Mi(gcT, "ScrambleRack"), vowel = Mi(gcT, "RollRoundVowel"),
                   shuffle = Mi(rackT, "Shuffle"), drawTile = Mi(gcT, "DrawTile"), produced = Mi(gcT, "FilterProduced");
        object active = Get(relicsT, null, "_active"); MethodInfo aAdd = active.GetType().GetMethod("Add"), aClear = active.GetType().GetMethod("Clear");
        MethodInfo storeAdd = Mi(storeT, "Add"), storeGet = Mi(storeT, "Get");
        int scenarios = 0, ops = 0;
        using (var w = Open("sim_draws.tsv"))
        {
            w.WriteLine("#S id seed mods cap rack staging uses vowel minted wooden rerollCost upgrades ore wood | O <op> -> state after | E stream state");
            int[] combos = { 0, 0, 0, 1, 2, 4, 8, 16, 32, 64, 128, 3, 5, 6, 12, 20, 33, 35, 96, 7, 15, 31, 63, 255, 9, 18, 36, 72, 144, 66 };
            for (int id = 0; id < 1500; id++)
            {
                string modDesc; object lm = CustomMods(combos[id % combos.Length], out modDesc);
                Activate("TESTLEVEL", lm);
                int cap = 6 + Pick(14), held = Pick(cap + 1), seed = unchecked((int)(lcg * 2654435761u)) ^ id;
                object gc = NewController(cap, seed);
                bool unique = (bool)Get(lmT, lm, "UniqueRackLetters");
                string rack = RandomLetters(held), staging = Pick(3) == 0 ? RandomLetters(1 + Pick(5)) : "";
                if (unique) { rack = new string(rack.Distinct().ToArray()); staging = new string(staging.Distinct().Where(c => rack.IndexOf(c) < 0).ToArray()); }
                SetRack(gc, rack); ((List<char>)Get(gcT, gc, "_staging")).AddRange(staging);
                var uses = (Dictionary<char, int>)Get(gcT, gc, "_letterUses");
                if ((bool)Get(lmT, lm, "LetterExhaustion")) for (int k = 0; k < 8; k++) uses["AEIOURSTLNDG"[Pick(12)]] = 3 + Pick(4);
                char rv = (bool)Get(lmT, lm, "OneVowelPerRound") && Pick(4) != 0 ? "AEIOU"[Pick(5)] : '\0';
                Set(gcT, gc, "_roundVowel", rv);
                bool minted = Pick(5) == 0, wooden = Pick(6) == 0;
                aClear.Invoke(active, null); if (minted) aAdd.Invoke(active, new object[] { "minted" }); if (wooden) aAdd.Invoke(active, new object[] { "wooden" });
                int rerollCost = Pick(3) == 0 ? 0 : 1 << Pick(5), upgrades = Pick(7), ore = Pick(4) == 0 ? 0 : 200, wood = Pick(4) == 0 ? 10 : 100000;
                Set(gcT, gc, "_rerollCost", rerollCost); Set(gcT, gc, "_rackUpgrades", upgrades);
                object store = Get(gcT, gc, "_store"); storeAdd.Invoke(store, new object[] { "ore", ore }); storeAdd.Invoke(store, new object[] { "wood", wood });
                w.WriteLine("S\t" + id + "\t" + seed + "\t" + modDesc + "\t" + cap + "\t" + (rack.Length > 0 ? rack : "-") + "\t" + (staging.Length > 0 ? staging : "-") + "\t" +
                            (uses.Count > 0 ? string.Join("", uses.Select(kv => kv.Key.ToString() + kv.Value)) : "-") + "\t" + (rv == '\0' ? "-" : rv.ToString()) + "\t" + (minted ? 1 : 0) + "\t" + (wooden ? 1 : 0) + "\t" + rerollCost + "\t" + upgrades + "\t" + ore + "\t" + wood);
                Random rng = (Random)Get(gcT, gc, "_rng");
                int steps = 2 + Pick(5);
                for (int s = 0; s < steps; s++)
                {
                    int op = Pick(8); string name;
                    if (op == 0) { name = "refill"; Call(refill, gc); }
                    else if (op == 1) { name = "reroll"; CallTail(reroll, gc); }
                    else if (op == 2) { name = "upgrade"; CallTail(upgrade, gc); }
                    else if (op == 3) { name = "shuffle"; Call(shuffle, Get(gcT, gc, "_rack"), rng); }
                    else if (op == 4) { name = "scramble"; Call(scramble, gc); }
                    else if (op == 5) { name = "vowel"; Call(vowel, gc, new object[] { null }); }
                    else if (op == 6)
                    {   // one tile, not added to the rack
                        name = "draw:" + (char)Call(drawTile, gc, new object[] { null });
                    }
                    else
                    {   // a word leaves the rack: remove up to 4 tiles, as building a word does
                        var l = (List<char>)Get(rackT, Get(gcT, gc, "_rack"), "_tiles"); int take = Math.Min(l.Count, 1 + Pick(4)); var gone = new StringBuilder();
                        for (int k = 0; k < take; k++) { int at = Pick(l.Count); gone.Append(l[at]); l.RemoveAt(at); }
                        name = "use:" + (gone.Length > 0 ? gone.ToString() : "-");
                    }
                    char v = (char)Get(gcT, gc, "_roundVowel"); string rk = RackOf(gc), st = StagingOf(gc);
                    w.WriteLine("O\t" + name + "\t" + (rk.Length > 0 ? rk : "-") + "\t" + (st.Length > 0 ? st : "-") + "\t" + Get(rackT, Get(gcT, gc, "_rack"), "<Capacity>k__BackingField") + "\t" + (v == '\0' ? "-" : v.ToString()) + "\t" +
                                Get(gcT, gc, "_rerollCost") + "\t" + Get(gcT, gc, "_rackUpgrades") + "\t" + storeGet.Invoke(store, new object[] { "ore" }) + "\t" + storeGet.Invoke(store, new object[] { "wood" }));
                    ops++;
                }
                w.WriteLine("E\t" + RngState(rng));
                scenarios++;
            }
            aClear.Invoke(active, null);
        }
        Console.WriteLine("draws: " + scenarios + " scenarios, " + ops + " operations");
    }

    // ---------------------------------------------------------------- relic offers
    static void Offers()
    {
        lcg = 4000012u;
        MethodInfo reset = Mi(relicsT, "Reset"), roll = Mi(relicsT, "RollOffer"), indecisive = Mi(relicsT, "GrantIndecisiveBonus"), grantRandom = Mi(relicsT, "GrantRandom"), nextCost = Mi(relicsT, "get_NextBuyCost"), pool = Mi(relicsT, "get_PoolCount");
        object active = Get(relicsT, null, "_active"); MethodInfo aAdd = active.GetType().GetMethod("Add"), aHas = active.GetType().GetMethod("Contains");
        IList activeList = (IList)Get(relicsT, null, "ActiveList"); Array all = (Array)Get(relicsT, null, "All");
        FieldInfo offerF = Fi(relicsT, "Offer"), posF = Fi(relicsT, "_deckPos"), rngF = Fi(relicsT, "_draftRng");
        var nonVoid = levels.Where(r => Field(r, "Difficulty") != "Void").Select(r => r[0]).ToList();
        int scenarios = 0, offers = 0;
        using (var w = Open("sim_offers.tsv"))
        {
            w.WriteLine("#S id level deterministic oneChoice draftSeed | O offer <ids> deckPos cost pool | P pick <i> <id> | G bonus <id granted or -> | R grant <id or -> | E stream state");
            for (int id = 0; id < 900; id++)
            {
                bool det = id % 2 == 0;
                string word = det ? VoidWords()[Pick(VoidWords().Count)] : nonVoid[Pick(nonVoid.Count)];
                object lm = Activate(word, null);
                if (id % 9 == 4) Set(lmT, lm, "OneRelicChoice", true);
                lcg = lcg * 1664525u + 1013904223u; int draft = unchecked((int)lcg);
                Set(dlT, null, "_seed", draft);
                Call(reset, null);
                w.WriteLine("S\t" + id + "\t" + word + "\t" + ((bool)Call(Mi(relicsT, "get_Deterministic"), null) ? 1 : 0) + "\t" + ((bool)Get(lmT, lm, "OneRelicChoice") ? 1 : 0) + "\t" + draft);
                int drafts = 3 + Pick(det ? 60 : 14);
                for (int dft = 0; dft < drafts; dft++)
                {
                    int cost = (int)Call(nextCost, null), poolCount = (int)Call(pool, null);
                    Call(roll, null);
                    Array offer = (Array)offerF.GetValue(null);
                    w.WriteLine("O\t" + string.Join(",", offer.Cast<object>().Select(x => RelicIx(x).ToString())) + "\t" + posF.GetValue(null) + "\t" + cost + "\t" + poolCount);
                    offers++;
                    var choices = offer.Cast<object>().Select((x, i) => new { x, i }).Where(t => t.x != null).ToList();
                    if (choices.Count == 0) break;
                    if (Pick(6) == 0 && (bool)aHas.Invoke(active, new object[] { "indecisive" }))
                    {   // the one reroll the "indecisive" relic allows: RerollOffer is RollOffer again
                        Call(roll, null); offer = (Array)offerF.GetValue(null);
                        w.WriteLine("O\t" + string.Join(",", offer.Cast<object>().Select(x => RelicIx(x).ToString())) + "\t" + posF.GetValue(null) + "\t" + cost + "\t" + poolCount);
                        offers++;
                        choices = offer.Cast<object>().Select((x, i) => new { x, i }).Where(t => t.x != null).ToList();
                        if (choices.Count == 0) break;
                    }
                    var ch = choices[Pick(choices.Count)];
                    // Relics.Pick without its Unity calls: the relic becomes active
                    string pid = (string)Get(relicDefT, ch.x, "id");
                    aAdd.Invoke(active, new object[] { pid }); activeList.Add(ch.x);
                    w.WriteLine("P\t" + ch.i + "\t" + RelicIx(ch.x));
                    if (pid == "indecisive")
                    {
                        var before = new HashSet<int>(activeList.Cast<object>().Select(RelicIx));
                        CallTail(indecisive, null);      // Relics.Grant ends in Unity calls; the relic is active by then
                        object got = null;
                        foreach (object r in all) if ((bool)aHas.Invoke(active, new object[] { (string)Get(relicDefT, r, "id") }) && !before.Contains(RelicIx(r))) got = r;
                        if (got != null && !activeList.Contains(got)) activeList.Add(got);
                        if (got != null) Set(relicsT, null, "_priceFreeRelics", (int)Get(relicsT, null, "_priceFreeRelics") + 1);
                        w.WriteLine("G\t" + RelicIx(got));
                    }
                    if (det && Pick(10) == 0)
                    {   // the wave-5 talent relic; in the other tiers it is drawn with Unity's generator
                        var before = new HashSet<int>(activeList.Cast<object>().Select(RelicIx));
                        CallTail(grantRandom, null);
                        object got = null;
                        foreach (object r in all) if ((bool)aHas.Invoke(active, new object[] { (string)Get(relicDefT, r, "id") }) && !before.Contains(RelicIx(r))) got = r;
                        if (got != null && !activeList.Contains(got)) activeList.Add(got);
                        w.WriteLine("R\t" + RelicIx(got));
                    }
                }
                w.WriteLine("E\t" + RngState((Random)rngF.GetValue(null)));
                scenarios++;
            }
        }
        Console.WriteLine("offers: " + scenarios + " scenarios, " + offers + " offers");
    }

    // ---------------------------------------------------------------- crystal letter-upgrade cards
    static void Cards()
    {
        lcg = 5000015u;
        MethodInfo open = Mi(gcT, "OpenCards"), rerollCard = Mi(gcT, "RerollCard"), apply = Mi(gcT, "ApplyCard"), lbReset = Mi(lbT, "Reset"), lbSet = Mi(lbT, "Set"), costM = Mi(gcT, "CrystalBuffCost"), valueM = Mi(gcT, "CrystalTierValue");
        MethodInfo storeAdd = Mi(storeT, "Add"), storeGet = Mi(storeT, "Get"), bKey = Mi(gcT, "BuffKey");
        IDictionary map = (IDictionary)Get(lbT, null, "_map");
        object active = Get(relicsT, null, "_active"); MethodInfo aAdd = active.GetType().GetMethod("Add"), aClear = active.GetType().GetMethod("Clear");
        FieldInfo rngF = Fi(gcT, "_cardRng");
        Func<object, string> state = gc =>
        {
            int n = (int)Get(gcT, gc, "_cardCount"); var parts = new List<string>();
            char[] letter = (char[])Get(gcT, gc, "_cardLetter"); Array type = (Array)Get(gcT, gc, "_cardType"); int[] tier = (int[])Get(gcT, gc, "_cardTier"); bool[] up = (bool[])Get(gcT, gc, "_cardUpgrade"); float[] val = (float[])Get(gcT, gc, "_cardValue"), old = (float[])Get(gcT, gc, "_cardOld");
            for (int i = 0; i < n; i++) parts.Add(letter[i] + ":" + (int)type.GetValue(i) + ":" + tier[i] + ":" + (up[i] ? 1 : 0) + ":" + Bits(val[i]) + ":" + Bits(old[i]));
            return parts.Count == 0 ? "-" : string.Join(" ", parts);
        };
        int scenarios = 0, drafts = 0;
        using (var w = Open("sim_cards.tsv"))
        {
            w.WriteLine("#S id seed crystalUpgrades crystalline noRerolls buffs(letter:key:valueBits:tier ...) | D cost cards(letter:type:tier:upgrade:valueBits:oldBits ...) | X i cards (after rerolling card i) | T i (card taken) | E crystalUpgrades stream state");
            Activate("TESTLEVEL", Activator.CreateInstance(lmT));
            for (int id = 0; id < 1200; id++)
            {
                object lm = Activator.CreateInstance(lmT); bool noRerolls = Pick(8) == 0; Set(lmT, lm, "NoLetterUpgradeRerolls", noRerolls); Activate("TESTLEVEL", lm);
                Call(lbReset, null);
                aClear.Invoke(active, null); bool crystalline = Pick(7) == 0; if (crystalline) aAdd.Invoke(active, new object[] { "crystalline" });
                int seed = unchecked((int)(lcg * 2246822519u)) ^ id, cu = Pick(3) == 0 ? 0 : Pick(14);
                // letters already upgraded: more of them the further into a run
                int have = Math.Min(26, Pick(1 + cu * 3)); var buffs = new List<string>();
                var letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".OrderBy(c => Pick(1000)).Take(id % 11 == 10 ? 26 : have).ToList();
                bool allGold = id % 50 == 49;                // every letter gold or diamond: nothing but tier upgrades, and none before the sixth draft
                if (allGold) letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".ToList();
                foreach (char c in letters)
                {
                    object bt = Enum.ToObject(buffT, Pick(24)); int tier = allGold ? 2 + (Pick(4) == 0 ? 1 : 0) : 1 + (Pick(3) == 0 ? 1 : 0) + (Pick(9) == 0 ? 1 : 0);
                    float v = (float)Call(valueM, null, c, bt, tier); string key = (string)Call(bKey, null, bt);
                    Call(lbSet, null, c, key, v, tier); buffs.Add(c + ":" + key + ":" + Bits(v) + ":" + tier);
                }
                object gc = NewController(10, 1);
                Set(gcT, gc, "_crystalUpgrades", cu);
                rngF.SetValue(null, new Random(seed));
                object store = Get(gcT, gc, "_store"); storeAdd.Invoke(store, new object[] { "crystal", 1 << 28 });
                w.WriteLine("S\t" + id + "\t" + seed + "\t" + cu + "\t" + (crystalline ? 1 : 0) + "\t" + (noRerolls ? 1 : 0) + "\t" + (buffs.Count > 0 ? string.Join(" ", buffs) : "-"));
                int rounds = 1 + Pick(6);
                for (int r = 0; r < rounds; r++)
                {
                    int before = (int)storeGet.Invoke(store, new object[] { "crystal" });
                    Set(gcT, gc, "_cardOpen", false);
                    Call(open, gc, true, false);
                    int paid = before - (int)storeGet.Invoke(store, new object[] { "crystal" });
                    if (!(bool)Get(gcT, gc, "_cardOpen")) { w.WriteLine("D\t-\t-"); break; }
                    w.WriteLine("D\t" + paid + "\t" + state(gc)); drafts++;
                    int n = (int)Get(gcT, gc, "_cardCount");
                    if (n == 0) break;
                    for (int k = 0; k < 2; k++) if (Pick(3) == 0) { int i = Pick(n); Call(rerollCard, gc, i); w.WriteLine("X\t" + i + "\t" + state(gc)); }
                    int take = Pick(n);
                    Call(apply, gc, take);
                    w.WriteLine("T\t" + take);
                }
                w.WriteLine("E\t" + Get(gcT, gc, "_crystalUpgrades") + "\t" + RngState((Random)rngF.GetValue(null)));
                scenarios++;
            }
            aClear.Invoke(active, null); Call(lbReset, null);
        }
        Console.WriteLine("cards: " + scenarios + " scenarios, " + drafts + " drafts");
        // LetterBuffs.Snapshot: what the upgraded letters of a word add to it
        MethodInfo snap = Mi(lbT, "Snapshot"); Type snT = T("Data.LetterSnapshot"); int snaps = 0;
        using (var w = Open("sim_snapshot.tsv"))
        {
            w.WriteLine("#buffs(letter:key:valueBits:tier ...)\tword\tdamage range armor hp harvestAmt harvestReduce atkSpd (bits)\tspecials name:bits");
            for (int id = 0; id < 400; id++)
            {
                Call(lbReset, null); var buffs = new List<string>();
                foreach (char c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ".OrderBy(c => Pick(1000)).Take(2 + Pick(12)))
                {
                    object bt = Enum.ToObject(buffT, Pick(24)); int tier = 1 + Pick(3); float v = (float)Call(valueM, null, c, bt, tier); string key = (string)Call(bKey, null, bt);
                    Call(lbSet, null, c, key, v, tier); buffs.Add(c + ":" + key + ":" + Bits(v) + ":" + tier);
                }
                for (int k = 0; k < 3; k++)
                {
                    string word = siteWords[Pick(siteWords.Length)]; object sn = Call(snap, null, word);
                    IDictionary sp = (IDictionary)Get(snT, sn, "specials");
                    w.WriteLine(string.Join(" ", buffs) + "\t" + word + "\t" + string.Join(" ", new[] { "damage", "range", "armor", "hp", "harvestAmt", "harvestReduce", "atkSpd" }.Select(f => Bits((float)Get(snT, sn, f)))) + "\t" +
                                (sp == null || sp.Count == 0 ? "-" : string.Join(" ", sp.Keys.Cast<string>().OrderBy(x => x, StringComparer.Ordinal).Select(x => x + ":" + Bits((float)sp[x])))));
                    snaps++;
                }
            }
            Call(lbReset, null);
        }
        Console.WriteLine("cards: " + snaps + " letter snapshots");
    }

    // ---------------------------------------------------------------- tags of every word (EscapeMenu.ComputeTags)
    static void Tags()
    {
        MethodInfo tags = Mi(escT, "ComputeTags"); int n = 0;
        using (var w = Open("sim_tags.tsv"))
        {
            foreach (DictionaryEntry e in byWord)
            {
                var set = ((IEnumerable)Call(tags, null, e.Value)).Cast<string>().OrderBy(x => x, StringComparer.Ordinal);
                w.WriteLine((string)e.Key + "\t" + string.Join(",", set)); n++;
            }
        }
        Console.WriteLine("tags: " + n + " words");
    }

    // ---------------------------------------------------------------- hint candidates (RackHint)
    static MethodInfo ruleFail, cursedHas;
    static bool AllowT<TDef>(string w, TDef def) { return !(bool)cursedHas.Invoke(null, new object[] { w }) && ruleFail.Invoke(null, new object[] { w }) == null; }
    static void Hints()
    {
        lcg = 6000018u;
        ruleFail = Mi(gcT, "WordRuleFail"); cursedHas = Mi(cwT, "Contains");
        Type funcT = typeof(Func<,,>).MakeGenericType(typeof(string), udefT, typeof(bool));
        Delegate allow = Delegate.CreateDelegate(funcT, typeof(SimDump).GetMethod("AllowT", BindingFlags.NonPublic | BindingFlags.Static).MakeGenericMethod(udefT));
        ConstructorInfo ctor = hintT.GetConstructors(F).Single(c => c.GetParameters().Length == 2);
        Type foundT = hintT.GetNestedType("Found", F); FieldInfo fWordF = Fi(foundT, "word"), fTagsF = Fi(foundT, "tags");
        // levels whose rules restrict words, and some that do not
        string[] ruleFields = { "MinWordLen", "MinScrabbleSum", "ValuableLettersRequired", "RequireDoubleLetter", "ForbidDoubleLetter", "WordsStartVowel", "WordsEndVowel", "WordsStartConsonant", "WordsEndConsonant", "RequiredLetter" };
        var ruled = levels.Where(r => ruleFields.Any(f => Field(r, f) != null)).ToList(); var plain = levels.Where(r => !ruleFields.Any(f => Field(r, f) != null)).ToList();
        int n = 0, words = 0;
        using (var w = Open("sim_hints.tsv"))
        {
            w.WriteLine("#rack\tlevel\tkinds in order\tper kind: kind=word,word,...|tag,tag,...   (words and tags sorted)");
            for (int id = 0; id < 420; id++)
            {
                string[] row = id % 3 == 0 ? plain[Pick(plain.Count)] : ruled[Pick(ruled.Count)];
                Activate(row[0], null);
                string rack = RandomLetters(id % 7 == 0 ? 3 + Pick(4) : 7 + Pick(9));
                object hint = ctor.Invoke(new object[] { rack.ToCharArray(), allow });
                var kinds = (List<string>)Get(hintT, hint, "Kinds"); IDictionary by = (IDictionary)Get(hintT, hint, "_byKind");
                var cols = new List<string>();
                foreach (string k in kinds)
                {
                    var ws = new List<string>(); var tg = new SortedSet<string>(StringComparer.Ordinal);
                    foreach (object f in (IEnumerable)by[k]) { ws.Add((string)fWordF.GetValue(f)); foreach (string t in (IEnumerable<string>)fTagsF.GetValue(f)) tg.Add(t); }
                    ws.Sort(StringComparer.Ordinal); words += ws.Count;
                    cols.Add(k + "=" + string.Join(",", ws) + "|" + string.Join(",", tg));
                }
                w.WriteLine(rack + "\t" + row[0] + "\t" + (kinds.Count > 0 ? string.Join(",", kinds) : "-") + (cols.Count > 0 ? "\t" + string.Join("\t", cols) : ""));
                n++;
            }
        }
        Console.WriteLine("hints: " + n + " racks, " + words + " candidate words");
    }

    // ---------------------------------------------------------------- quests of a level (Quests.Init, SpawnMinor, ClaimMinor)
    static bool questSetup;
    static string[] defWordsFile;
    static IDictionary defsByWord;
    static void QuestSetup()
    {
        if (questSetup) return; questSetup = true;
        Type qsT = T("Sim.Quests"), ddT = T("Data.DefinitionDatabase");
        // DefinitionDatabase.Load: every "w" of definitions.json is a key
        var cat = (Dictionary<string, object>)J.Parse(File.ReadAllText(Path.Combine(sa, "definitions.json")));
        FieldInfo by = Fi(ddT, "_byWord"); defsByWord = (IDictionary)Activator.CreateInstance(by.FieldType); Type tup = by.FieldType.GetGenericArguments()[1];
        foreach (Dictionary<string, object> e in (List<object>)cat["defs"])
        {
            object p, d; e.TryGetValue("p", out p); e.TryGetValue("d", out d);
            defsByWord[(string)e["w"]] = Activator.CreateInstance(tup, new object[] { p as string, d as string });
        }
        by.SetValue(null, defsByWord);
        // Quests.DefinitionWords: the lines of definition_quest_words.txt, trimmed, lower case, without blanks and # lines
        defWordsFile = File.ReadAllLines(Path.Combine(sa, "definition_quest_words.txt")).Select(x => x.Trim().ToLowerInvariant()).Where(x => x.Length > 0 && x[0] != '#').ToArray();
        Set(qsT, null, "_definitionWords", defWordsFile);
    }
    static string QuestData()
    {
        QuestSetup();
        Type qsT = T("Sim.Quests"); var o = new StringBuilder();
        o.Append("\"questMajorKinds\": [" + string.Join(", ", ((Array)Get(qsT, null, "MajorKinds")).Cast<object>().Select(x => ((int)x).ToString())) + "],\n");
        o.Append("\"questMinorKinds\": [" + string.Join(", ", ((Array)Get(qsT, null, "MinorKinds")).Cast<object>().Select(x => ((int)x).ToString())) + "],\n");
        o.Append("\"questMinorStats\": [" + string.Join(", ", ((IEnumerable)Get(qsT, null, "MinorStatWeights")).Cast<object>().Select(x => "[" + Js(x.GetType().GetField("Item1").GetValue(x).ToString()) + ", " + x.GetType().GetField("Item2").GetValue(x) + "]")) + "],\n");
        // the words a "goal word" quest can name and a "mystery word" quest can hide, in the game's order, already cut to
        // the ones in the word table (and, for mystery words, 4-5 letters with a definition)
        o.Append("\"questGoalWords\": [" + string.Join(", ", ((string[])Get(qsT, null, "EightLetterWords")).Where(w => byWord.Contains(w.ToLowerInvariant())).Select(Js)) + "],\n");
        o.Append("\"questMysteryWords\": " + Js(string.Join(" ", defWordsFile.Where(w => w.Length >= 4 && w.Length <= 5 && byWord.Contains(w) && defsByWord.Contains(w)))) + ",\n");
        MethodInfo val = Mi(qsT, "MinorRewardValue"); Type statT = qsT.GetNestedType("MinorStat", F);
        o.Append("\"questMinorRewards\": {");
        var parts = new List<string>();
        foreach (object st in Enum.GetValues(statT))
        {
            var vals = new List<string>();
            for (int claimed = 0; claimed <= 36; claimed++) { Set(qsT, null, "_claimed", claimed); vals.Add(Rs((float)Call(val, null, st))); }
            parts.Add(Js(st.ToString()) + ": [" + string.Join(", ", vals) + "]");
        }
        Set(qsT, null, "_claimed", 0);
        o.Append(string.Join(", ", parts) + "},\n");
        o.Append("\"questKindNames\": [" + string.Join(", ", Enum.GetNames(qsT.GetNestedType("Kind", F)).Select(Js)) + "],\n");
        MethodInfo waves = Mi(lmT, "BaseWaves"), costM = Mi(balT, "Cost");
        o.Append("\"tierWaves\": [" + string.Join(", ", Enum.GetValues(diffT).Cast<object>().Select(d => Call(waves, null, d).ToString())) + "],\n");
        o.Append("\"balanceCost\": {" + string.Join(", ", new[] { "damage", "toughness", "range", "armor" }.Select(k => Js(k) + ": " + Rs((float)Call(costM, null, k)))) + "},\n");
        Type ctT = T("Meta.CommunalTalents"), defT = ctT.GetNestedType("Def", F);
        o.Append("\"communalTalents\": [" + string.Join(", ", ((Array)Get(ctT, null, "Defs")).Cast<object>().Select(d => "{\"id\": " + Js((string)Get(defT, d, "Id")) + ", \"name\": " + Js((string)Get(defT, d, "Name")) + ", \"format\": " + Js((string)Get(defT, d, "Format")) +
                 ", \"values\": [" + string.Join(", ", ((float[])Get(defT, d, "Values")).Select(Rs)) + "]}")) + "],\n");
        return o.ToString();
    }
    static void Quests()
    {
        lcg = 7000021u;
        QuestSetup();
        Type qsT = T("Sim.Quests"), qT = qsT.GetNestedType("Quest", F);
        MethodInfo init = Mi(qsT, "Init"), claim = Mi(qsT, "ClaimMinor"), title = Mi(qsT, "Title");
        IList active = (IList)Get(qsT, null, "_active");
        Func<object, string> show = q =>
        {
            char letter = (char)Get(qT, q, "letter"); string word = (string)Get(qT, q, "word");
            return (int)Get(qT, q, "kind") + ":" + Get(qT, q, "target") + ":" + (letter == '\0' ? "-" : letter.ToString()) + ":" + (word ?? "-") + ":" + (int)Get(qT, q, "rewardStat");
        };
        int[] supplies = { 0, int.MaxValue, 1100, 400, 0, int.MaxValue };
        int n = 0, claims = 0; var kinds = new Dictionary<int, int>();
        using (var w = Open("sim_quests.tsv"))
        {
            w.WriteLine("#level\ttier\tmap supply\tmajor (kind:target:letter:word:rewardStat or -)\tminor order (kinds)\tfirst minors\tthen: claimed slot > minors after\t...\tquest titles at the start");
            for (int li = 0; li < levels.Count; li++)
            {
                string[] row = levels[li];
                bool tileRule = Field(row, "LetterExhaustion") != null || Field(row, "NoOnePointConsonants") != null || Field(row, "UniqueRackLetters") != null || Field(row, "OneVowelPerRound") != null;
                if (li % 9 != 0 && !(tileRule && li % 2 == 0) && row[0] != "achalasia") continue;   // achalasia: a level seen in play (see README of the checks)
                object lm = Activate(row[0], null);
                int supply = supplies[n % supplies.Length];
                Set(relicsT, null, "ScorchedStacks", supply);
                Call(init, null, Seed(row[0].ToUpperInvariant()));
                var all = active.Cast<object>().ToList();
                object major = all.FirstOrDefault(q => (bool)Get(qT, q, "major"));
                var cols = new List<string>();
                cols.Add(row[0]); cols.Add(DiffIndex(row).ToString()); cols.Add(supply.ToString());
                cols.Add(major == null ? "-" : show(major));
                cols.Add(string.Join(",", ((IEnumerable)Get(qsT, null, "_minorOrder")).Cast<object>().Select(x => ((int)x).ToString())));
                Func<string> minors = () => { var l = active.Cast<object>().Where(q => !(bool)Get(qT, q, "major")).Select(show).ToList(); return l.Count == 0 ? "-" : string.Join(" ", l); };
                cols.Add(minors());
                string titles = string.Join(" | ", all.Select(q => (string)Call(title, null, q)));
                foreach (object q in all) { int k = (int)Get(qT, q, "kind"); int c; kinds.TryGetValue(k, out c); kinds[k] = c + 1; }
                for (int step = 0; step < 9; step++)
                {
                    var ms = active.Cast<object>().Where(q => !(bool)Get(qT, q, "major")).ToList();
                    if (ms.Count == 0) break;
                    int slot = Pick(ms.Count);
                    Call(claim, null, ms[slot]);
                    cols.Add(slot + ">" + minors()); claims++;
                }
                cols.Add(titles);
                w.WriteLine(string.Join("\t", cols)); n++;
            }
        }
        Set(relicsT, null, "ScorchedStacks", 0);
        Console.WriteLine("quests: " + n + " levels, " + claims + " claims; kinds seen at the start: " + string.Join(" ", kinds.OrderBy(k => k.Key).Select(k => k.Key + "x" + k.Value)));
    }

    // ---------------------------------------------------------------- mastery bonus (WordMastery.Apply)
    static void Apply()
    {
        MethodInfo apply = Mi(wmT, "Apply"), clone = Mi(udefT, "ShallowClone"); var masks = (Dictionary<string, int>)Get(wmT, null, "_masks");
        Type specT = T("Data.SpecialDef"); int n = 0;
        string[] fs = { "health", "armor", "damage", "range", "attackInterval", "harvestAmount", "harvestRange", "harvestInterval" };
        using (var w = Open("sim_apply.tsv"))
        {
            w.WriteLine("#word\tkind\tin: " + string.Join(" ", fs) + " (float bits)\tin specials name:bits\tout stats\tout specials\tmastered");
            var keys = byWord.Keys.Cast<string>().ToList();
            for (int k = 0; k < keys.Count; k += 97)
            {
                string word = keys[k]; object def = byWord[word]; string kind = (string)Get(udefT, def, "kind");
                object c = Call(clone, def);
                Func<object, string> stats = d => string.Join(" ", fs.Select(f => Bits((float)Get(udefT, d, f))));
                Func<object, string> specials = d => { Array sp = (Array)Get(udefT, d, "specials"); return sp == null || sp.Length == 0 ? "-" : string.Join(" ", sp.Cast<object>().Select(s => (string)Get(specT, s, "name") + ":" + Bits((float)Get(specT, s, "value")))); };
                string inS = stats(c), inP = specials(c);
                masks.Clear(); masks[word] = 7;
                Call(apply, null, c);
                w.WriteLine(word + "\t" + kind + "\t" + inS + "\t" + inP + "\t" + stats(c) + "\t" + specials(c) + "\t" + ((bool)Get(udefT, c, "mastered") ? 1 : 0));
                n++;
            }
            masks.Clear();
        }
        Console.WriteLine("apply: " + n + " words");
    }

    // ---------------------------------------------------------------- metaword gains (MetaWords.MakeSource)
    // What every building in a row gains while the row spells a word, with and without the ELOQUENT talent
    // (+25% meta-word effect). Cursed words take the game's own cursed definition, as MetaWords.CollectRun does.
    static void MetaGains()
    {
        Type mwT = T("Sim.MetaWords"), srcT = T("Sim.MetaWordSource");
        MethodInfo make = Mi(mwT, "MakeSource"), cursedDef = Mi(mwT, "CursedMetaDef"), isCursed = Mi(cwT, "Contains");
        int[] picks = (int[])Get(talT, null, "_picks"); int keep = picks[4], n = 0;
        Func<object, string> show = d => { var m = d as Dictionary<string, float>; return m == null || m.Count == 0 ? "-" : string.Join(" ", m.Select(kv => kv.Key + ":" + Bits(kv.Value))); };
        using (var w = Open("sim_meta.tsv"))
        {
            w.WriteLine("#word	kind	eloquent	adds stat:bits	mults	specials");
            var keys = byWord.Keys.Cast<string>().ToList();
            var cursed = ((IEnumerable<string>)Call(Mi(cwT, "get_All"), null)).ToList();
            var words = new List<string>();
            for (int k = 0; k < keys.Count; k += 23) words.Add(keys[k]);
            foreach (string c in cursed) if (!words.Contains(c)) words.Add(c);
            foreach (string c in new[] { "hahas" }) if (byWord.Contains(c) && !words.Contains(c)) words.Add(c);      // a gain read off a running game: +3 range, +45.16 slow with the talent
            foreach (string word in words)
            {
                bool cw = (bool)Call(isCursed, null, word);
                object def = cw ? Call(cursedDef, null, word) : byWord[word];
                string kind = (string)Get(udefT, def, "kind");
                if (kind == "FACTORY") continue;
                for (int e = 0; e < 2; e++)
                {
                    picks[4] = e == 1 ? 0 : -1;
                    object src = Call(make, null, def, false);
                    w.WriteLine(word + "\t" + (cw ? "CURSED" : kind) + "\t" + e + "\t" + show(Get(srcT, src, "adds")) + "\t" + show(Get(srcT, src, "mults")) + "\t" + show(Get(srcT, src, "specials")));
                }
                n++;
            }
            picks[4] = keep;
        }
        Console.WriteLine("meta: " + n + " words, each with and without the talent");
    }

    // ---------------------------------------------------------------- mastery goals of every level word
    static void Goals()
    {
        // SemanticDB.VectorSet.Load, from the bytes of the "semantic_vectors" resource
        byte[] res = File.ReadAllBytes(Path.Combine(dataDir, "resources.assets"));
        byte[] name = Encoding.ASCII.GetBytes("semantic_vectors"); int at = -1;
        for (int i = 4; i + name.Length + 16 < res.Length && at < 0; i++)
        {
            if (res[i] != (byte)'s' || BitConverter.ToInt32(res, i - 4) != name.Length) continue;
            bool ok = true; for (int k = 0; k < name.Length && ok; k++) ok = res[i + k] == name[k];
            if (!ok) continue;
            int p0 = i + name.Length; p0 = (p0 + 3) & ~3;           // aligned; then the byte count, then the bytes
            if (res[p0 + 4] == (byte)'S' && res[p0 + 5] == (byte)'S' && res[p0 + 6] == (byte)'V') at = p0 + 4;
        }
        if (at < 0) throw new Exception("semantic_vectors not found in resources.assets");
        bool v2 = res[at + 3] == (byte)'2'; int pos = at + 4, count = BitConverter.ToInt32(res, pos), dims = BitConverter.ToInt32(res, pos + 4); pos += 8;
        object vs = Activator.CreateInstance(vsT, true);
        string[] words = new string[count]; sbyte[] q = new sbyte[count * dims]; byte[] flags = v2 ? new byte[count] : null; var index = new Dictionary<string, int>(count);
        for (int i = 0; i < count; i++)
        {
            int len = res[pos++]; words[i] = Encoding.UTF8.GetString(res, pos, len); pos += len;
            if (v2) flags[i] = res[pos++];
            Buffer.BlockCopy(res, pos, q, i * dims, dims); pos += dims;
            index[words[i]] = i;
        }
        Set(vsT, vs, "_words", words); Set(vsT, vs, "_q", q); Set(vsT, vs, "_flags", flags); Set(vsT, vs, "_index", index); Set(vsT, vs, "_count", count); Set(vsT, vs, "_dims", dims);
        Set(semT, null, "_main", vs);
        Console.WriteLine("goals: semantic vectors " + count + " x " + dims);

        MethodInfo pick = Mi(wmT, "PickLevels"), tierOf = Mi(wmT, "TierOfWord"), isLevel = Mi(wmT, "IsLevelWord"), ensure = Mi(wmT, "EnsureTiers"), goalsFor = Mi(wmT, "GoalsFor"), score = Mi(wmT, "ScoreTarget");
        Call(ensure, null);
        // level words in the order of docs\data\words.txt (the order of levels.txt too)
        var site = new List<string>(); for (int i = 0; i < siteWords.Length; i++) if (siteKinds[i] == 'T' || siteKinds[i] == 'H') site.Add(siteWords[i]);
        var levelNo = new Dictionary<string, int>(); for (int i = 0; i < site.Count; i++) levelNo[site[i]] = i;
        string[][] picked = new string[site.Count][]; int[] tiers = new int[site.Count];
        int done = 0; var sw = System.Diagnostics.Stopwatch.StartNew();
        Parallel.For(0, site.Count, new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, Environment.ProcessorCount - 4) }, i =>
        {
            string wd = site[i];
            if (!(bool)isLevel.Invoke(null, new object[] { wd })) return;
            object tier = tierOf.Invoke(null, new object[] { wd });
            tiers[i] = (int)tier;
            picked[i] = (string[])pick.Invoke(null, new object[] { wd, tier });
            int d = Interlocked.Increment(ref done);
            if (d % 20000 == 0) Console.WriteLine("  " + d + " words, " + sw.Elapsed.TotalSeconds.ToString("0") + " s");
        });
        // the same through GoalsFor, one thread, for a sample: the parallel calls must agree with it
        int checkedSerial = 0, bad = 0;
        for (int i = 0; i < site.Count; i += 211)
        {
            if (picked[i] == null) continue;
            Array g = (Array)Call(goalsFor, null, site[i]); Type goalT = g.GetType().GetElementType();
            for (int k = 0; k < 3; k++)
            {
                string lv = (string)Get(goalT, g.GetValue(k), "level"), want = picked[i][k] == null ? null : picked[i][k].ToUpperInvariant();
                if (lv != want) bad++;
                if (k == 1 && (int)Get(goalT, g.GetValue(k), "score") != (int)Call(score, null, Enum.ToObject(diffT, tiers[i]))) bad++;
            }
            checkedSerial++;
        }
        if (bad > 0) throw new Exception("parallel PickLevels disagrees with GoalsFor on " + bad + " goals");
        int missing = 0, holes = 0, unknown = 0;
        var doc = new StringBuilder();
        using (var w = Open("sim_goals.tsv"))
        {
            w.WriteLine("#word\ttier\tsolo clear level\tscore level\tmajor quest level");
            for (int i = 0; i < site.Count; i++)
            {
                if (picked[i] == null) { missing++; doc.Append('\n'); continue; }
                var cells = new List<string>();
                foreach (string lv in picked[i])
                {
                    if (lv == null) { holes++; cells.Add("-"); continue; }
                    int no; if (!levelNo.TryGetValue(lv, out no)) { unknown++; cells.Add("-"); continue; }
                    cells.Add(B36(no));
                }
                doc.Append(string.Join(" ", cells)).Append('\n');
                w.WriteLine(site[i] + "\t" + tiers[i] + "\t" + string.Join("\t", picked[i].Select(x => x ?? "-")));
            }
        }
        File.WriteAllText(Path.Combine(docsData, "mastery.txt"), doc.ToString(), new UTF8Encoding(false));
        Console.WriteLine("goals: " + site.Count + " level words in " + sw.Elapsed.TotalSeconds.ToString("0") + " s; " + missing + " not masterable, " + holes + " empty goal slots, " + unknown + " goal levels not in the site's list; " +
                          checkedSerial + " words checked against GoalsFor; docs/data/mastery.txt " + doc.Length + " bytes");
    }
    // ---------------------------------------------------------------- semantic bonus: the game's own SemanticBuffs, for a sample of buildings
    /// <summary>The bytes of a text asset in resources.assets: its name (length, bytes, padding to four), then its contents (length, bytes).</summary>
    static byte[] Asset(byte[] res, string name, Func<byte[], int, bool> looksRight)
    {
        byte[] nm = Encoding.ASCII.GetBytes(name);
        for (int i = 4; i + nm.Length + 16 < res.Length; i++)
        {
            if (res[i] != nm[0] || BitConverter.ToInt32(res, i - 4) != nm.Length) continue;
            bool ok = true; for (int k = 0; k < nm.Length && ok; k++) ok = res[i + k] == nm[k];
            if (!ok) continue;
            int p0 = (i + nm.Length + 3) & ~3, n = BitConverter.ToInt32(res, p0);
            if (n <= 0 || p0 + 4 + n > res.Length || !looksRight(res, p0 + 4)) continue;
            byte[] outb = new byte[n]; Buffer.BlockCopy(res, p0 + 4, outb, 0, n); return outb;
        }
        throw new Exception(name + " not found in resources.assets");
    }
    /// <summary>SemanticDB.VectorSet.Load, from the asset's bytes.</summary>
    static object VectorSetOf(byte[] b)
    {
        bool v2 = b[3] == (byte)'2'; int pos = 4, count = BitConverter.ToInt32(b, pos), dims = BitConverter.ToInt32(b, pos + 4); pos += 8;
        object vs = Activator.CreateInstance(vsT, true);
        string[] words = new string[count]; sbyte[] q = new sbyte[count * dims]; byte[] flags = v2 ? new byte[count] : null; var index = new Dictionary<string, int>(count);
        for (int i = 0; i < count; i++)
        {
            int len = b[pos++]; words[i] = Encoding.UTF8.GetString(b, pos, len); pos += len;
            if (v2) flags[i] = b[pos++];
            Buffer.BlockCopy(b, pos, q, i * dims, dims); pos += dims;
            index[words[i]] = i;
        }
        Set(vsT, vs, "_words", words); Set(vsT, vs, "_q", q); Set(vsT, vs, "_flags", flags); Set(vsT, vs, "_index", index); Set(vsT, vs, "_count", count); Set(vsT, vs, "_dims", dims);
        return vs;
    }
    static void Semantic()
    {
        byte[] res = File.ReadAllBytes(Path.Combine(dataDir, "resources.assets"));
        Func<byte[], int, bool> ssv = (r, at) => r[at] == (byte)'S' && r[at + 1] == (byte)'S' && r[at + 2] == (byte)'V';
        Set(semT, null, "_main", VectorSetOf(Asset(res, "semantic_vectors", ssv)));
        Set(semT, null, "<Bare>k__BackingField", VectorSetOf(Asset(res, "semantic_vectors_bare", ssv)));
        // SemanticBuffs.EnsurePairs: lines of "building<TAB>modifier modifier ...", split on '\n', the modifiers trimmed and split on ' '
        Type sbT = T("Sim.SemanticBuffs");
        var pairs = new Dictionary<string, HashSet<string>>();
        foreach (string line in Encoding.UTF8.GetString(Asset(res, "semantic_pairs", (r, at) => true)).Split('\n'))
        {
            int t = line.IndexOf('\t');
            if (t > 0) pairs[line.Substring(0, t)] = new HashSet<string>(line.Substring(t + 1).Trim().Split(' '));
        }
        Set(sbT, null, "_pairs", pairs);
        Set(sbT, null, "_rowsQ", null); Set(sbT, null, "_rowsA", null); Set(sbT, null, "_bareQ", null); Set(sbT, null, "_bareA", null);
        Call(Mi(sbT, "Reset"), null);
        MethodInfo fraction = Mi(sbT, "Fraction"), hostFor = Mi(sbT, "HostFor");
        Type hostT = sbT.GetNestedType("Host", F), winT = sbT.GetNestedType("Win", F);
        // A sample of the site's buildings: the game's own example and every 293rd tower and harvester of words.txt.
        var hosts = new List<string> { "soup", "artillery", "chicken" };
        int seen = 0;
        for (int i = 0; i < siteWords.Length; i++) if (char.ToUpperInvariant(siteKinds[i]) == 'T' || char.ToUpperInvariant(siteKinds[i]) == 'H') { if (seen++ % 293 == 0) hosts.Add(siteWords[i]); }
        int nPairs = 0, nHosts = 0;
        using (var w = Open("sem_fraction.tsv"))
        {
            w.WriteLine("#building\tmodifier=share of the bonus (SemanticBuffs.Fraction), for every modifier with a share above zero");
            foreach (string h in hosts.Distinct())
            {
                // Every modifier the game could give a share to: those on its four ranked lists for this building, and its named pairs.
                var mods = new SortedSet<string>(StringComparer.Ordinal);
                object host = Call(hostFor, null, h);
                if (host != null) foreach (string f in new[] { "q", "a", "bq", "ba" })
                {
                    object win = Get(hostT, host, f);
                    if (win != null) foreach (string m in ((Dictionary<string, int>)Get(winT, win, "rank")).Keys) mods.Add(m);
                }
                HashSet<string> named; if (pairs.TryGetValue(h, out named)) foreach (string m in named) mods.Add(m);
                var cells = new List<string>();
                foreach (string m in mods)
                {
                    float fr = (float)Call(fraction, null, h, m);
                    if (fr > 0f) { cells.Add(m + "=" + fr.ToString("R", Inv)); nPairs++; }
                }
                w.WriteLine(h + "\t" + string.Join("\t", cells)); nHosts++;
            }
        }
        Console.WriteLine("sem: " + nHosts + " buildings, " + nPairs + " pairs with a share of the semantic bonus");
    }
    static string B36(int v) { const string d = "0123456789abcdefghijklmnopqrstuvwxyz"; if (v == 0) return "0"; var sb = new StringBuilder(); while (v > 0) { sb.Insert(0, d[v % 36]); v /= 36; } return sb.ToString(); }
}
