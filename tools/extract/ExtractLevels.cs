// Dumps, for every level word, the level's difficulty and modifiers by calling the installed
// game's own LevelMods.For(word) offline. Reads the game folder only.
//
//   ExtractLevels.exe <managedDir> <streamingAssetsDir> <outDir>
//
// Writes <outDir>/levels.tsv (one line per level) and <outDir>/tables.txt (tier and mod tables).
// Compiled with the C# 5 compiler that ships with Windows, so no newer syntax.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

static class ExtractLevels
{
    const BindingFlags F = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance;
    static Assembly game;
    static Type T(string n) { return game.GetType("SticksAndStones." + n, true); }

    static string Str(object v)
    {
        if (v == null) return "";
        if (v is float) return ((float)v).ToString("R", CultureInfo.InvariantCulture);
        if (v is double) return ((double)v).ToString("R", CultureInfo.InvariantCulture);
        if (v is bool) return (bool)v ? "1" : "0";
        if (v is char) return (char)v == '\0' ? "" : v.ToString();
        if (v is string) return (string)v;
        if (v is IEnumerable) return string.Join("|", ((IEnumerable)v).Cast<object>().Select(Str));
        return Convert.ToString(v, CultureInfo.InvariantCulture);
    }
    static bool IsDefault(object v)
    {
        if (v == null) return true;
        if (v is bool) return !(bool)v;
        if (v is char) return (char)v == '\0';
        if (v is int) return (int)v == 0;
        if (v is float) return (float)v == 0f;
        if (v is string) return ((string)v).Length == 0;
        if (v is ICollection) return ((ICollection)v).Count == 0;
        return false;
    }
    static string Dump(object o)
    {
        if (o == null) return "null";
        Type t = o.GetType();
        if (t.IsPrimitive || t.IsEnum || o is string) return Str(o);
        if (o is IEnumerable) return "[" + string.Join(",", ((IEnumerable)o).Cast<object>().Select(Dump)) + "]";
        var parts = new List<string>();
        foreach (FieldInfo f in t.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance))
            parts.Add(f.Name + "=" + Dump(f.GetValue(o)));
        return "{" + string.Join("; ", parts) + "}";
    }

    static int Main(string[] a)
    {
        string managed = a[0], sa = a[1], outDir = a[2];
        game = Assembly.LoadFrom(Path.Combine(managed, "Assembly-CSharp.dll"));
        Directory.CreateDirectory(outDir);

        var kinds = new Dictionary<string, string>();
        foreach (Match m in Regex.Matches(File.ReadAllText(Path.Combine(sa, "units.json")),
                 "\"word\"\\s*:\\s*\"([^\"]+)\"\\s*,\\s*\"kind\"\\s*:\\s*\"([A-Z_]+)\""))
            kinds[m.Groups[1].Value.ToLowerInvariant()] = m.Groups[2].Value;
        foreach (string l in File.ReadAllLines(Path.Combine(sa, "blacklist.txt"))) kinds.Remove(l.Trim().ToLowerInvariant());

        Type lmT = T("Meta.LevelMods"), ctxT = T("Meta.LevelContext"), diffT = T("Meta.Difficulty");
        MethodInfo forM = lmT.GetMethod("For", F), seedM = ctxT.GetMethod("StableSeed", F);
        MethodInfo facM = ctxT.GetMethod("FactionOf", F), terM = ctxT.GetMethod("TerrainOf", F);
        MethodInfo scoreM = lmT.GetMethod("DifficultyScore", F);
        FieldInfo cacheT = lmT.GetField("_cacheTut", F);
        if (cacheT != null) cacheT.SetValue(null, false);

        // ---- tables -----------------------------------------------------------------------
        var tb = new StringBuilder();
        Action<string, Func<object>> safe = (label, fn) =>
        {
            try { tb.AppendLine(label + "\t" + Dump(fn())); }
            catch (Exception e) { while (e.InnerException != null) e = e.InnerException; tb.AppendLine(label + "\tERROR " + e.Message); }
        };
        Type rankT = game.GetType("SticksAndStones.Meta.PlayerRank", false);
        foreach (object d in Enum.GetValues(diffT))
        {
            object dd = d;
            foreach (string name in new[] { "TierMinScore", "ScoreMult", "BaseWaves", "Spec" })
            {
                MethodInfo mi = lmT.GetMethod(name, F);
                if (mi != null) safe("tier." + dd + "." + name, () => mi.Invoke(null, new[] { dd }));
            }
            if (rankT != null)
                foreach (MethodInfo mi in rankT.GetMethods(F).Where(x => x.IsStatic && x.GetParameters().Length == 1 && x.GetParameters()[0].ParameterType == diffT))
                { MethodInfo m2 = mi; safe("rank." + dd + "." + m2.Name, () => m2.Invoke(null, new[] { dd })); }
        }
        foreach (FieldInfo f in lmT.GetFields(F).Where(x => x.IsStatic && !x.Name.StartsWith("_")))
        { FieldInfo f2 = f; safe("static." + f2.Name, () => f2.IsLiteral ? f2.GetRawConstantValue() : f2.GetValue(null)); }
        if (rankT != null)
        {
            foreach (FieldInfo f in rankT.GetFields(F).Where(x => x.IsStatic))
            { FieldInfo f2 = f; safe("rankstatic." + f2.Name, () => f2.IsLiteral ? f2.GetRawConstantValue() : f2.GetValue(null)); }
            foreach (MethodInfo mi in rankT.GetMethods(F).Where(x => x.IsStatic && x.GetParameters().Length == 1 && x.GetParameters()[0].ParameterType == typeof(int) && x.ReturnType != typeof(void)))
                for (int r = 0; r <= 8; r++) { MethodInfo m2 = mi; int r2 = r; safe("rank." + r2 + "." + m2.Name, () => m2.Invoke(null, new object[] { r2 })); }
        }
        File.WriteAllText(Path.Combine(outDir, "tables.txt"), tb.ToString(), new UTF8Encoding(false));

        // ---- levels -----------------------------------------------------------------------
        var words = kinds.Where(k => (k.Value == "TOWER" || k.Value == "HARVESTER") && k.Key.Length >= 3 && k.Key.All(c => c >= 'a' && c <= 'z'))
                         .Select(k => k.Key).OrderBy(x => x, StringComparer.Ordinal).ToArray();
        FieldInfo[] inst = lmT.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance);
        int fails = 0;
        using (var w = new StreamWriter(Path.Combine(outDir, "levels.tsv"), false, new UTF8Encoding(false)))
        {
            w.NewLine = "\n";
            foreach (string word in words)
            {
                string up = word.ToUpperInvariant();
                try
                {
                    int seed = (int)seedM.Invoke(null, new object[] { up });
                    object lm = forM.Invoke(null, new object[] { up });
                    var parts = new List<string>();
                    foreach (FieldInfo f in inst)
                    {
                        object v = f.GetValue(lm);
                        if (!IsDefault(v)) parts.Add(f.Name + "=" + Str(v));
                    }
                    w.WriteLine(word + "\t" + Str(scoreM.Invoke(null, new object[] { up })) + "\t" + facM.Invoke(null, new object[] { seed }) + "\t" + terM.Invoke(null, new object[] { seed }) + "\t" + string.Join("\t", parts));
                }
                catch (Exception e)
                {
                    while (e.InnerException != null) e = e.InnerException;
                    if (fails++ < 5) Console.WriteLine(word + ": " + e.GetType().Name + " " + e.Message);
                }
            }
        }
        Console.WriteLine(words.Length + " levels, " + fails + " failed");
        return fails > 0 ? 2 : 0;
    }
}
