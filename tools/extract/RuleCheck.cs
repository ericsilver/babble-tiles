// Ground truth for the site's rule code: asks the installed game's own functions whether a word
// is allowed on a level. Reads the game folder only.
//
//   RuleCheck.exe <managedDir> <levelsFile> <wordsFile> <outDir>
//
// levelsFile: one level word per line. wordsFile: one candidate word per line.
// Writes wordrule.tsv (level, word, message from GameController.WordRuleFail or ""),
// starter.tsv (level, word, 1/0 from LevelMods.StarterWordAllowed) and consts.txt.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;

static class RuleCheck
{
    const BindingFlags F = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance;
    static Assembly game;
    static Type T(string n) { return game.GetType("SticksAndStones." + n, true); }
    static string S(object v)
    {
        if (v == null) return "null";
        if (v is float) return ((float)v).ToString("R", CultureInfo.InvariantCulture);
        if (v is string) return (string)v;
        if (v is IEnumerable) return "[" + string.Join(",", ((IEnumerable)v).Cast<object>().Select(S)) + "]";
        return Convert.ToString(v, CultureInfo.InvariantCulture);
    }

    static int Main(string[] a)
    {
        string managed = a[0]; string[] levels = File.ReadAllLines(a[1]), words = File.ReadAllLines(a[2]); string outDir = a[3];
        game = Assembly.LoadFrom(Path.Combine(managed, "Assembly-CSharp.dll"));
        Type lmT = T("Meta.LevelMods"), ctxT = T("Meta.LevelContext"), gcT = T("Game.GameController");
        MethodInfo forM = lmT.GetMethod("For", F), seedM = ctxT.GetMethod("StableSeed", F), fail = gcT.GetMethod("WordRuleFail", F), starter = lmT.GetMethod("StarterWordAllowed", F);
        FieldInfo seedWord = ctxT.GetField("SeedWord", F), ctxSeed = ctxT.GetField("Seed", F), cacheF = lmT.GetField("_cache", F), cacheW = lmT.GetField("_cacheWord", F), has = lmT.GetField("_has", F), cacheT = lmT.GetField("_cacheTut", F);
        cacheT.SetValue(null, false);

        // constants
        var sb = new StringBuilder();
        foreach (string tn in new[] { "Game.GameController", "Sim.WaveManager", "Sim.Building", "Sim.Relics", "Sim.LetterBuffs", "Sim.MetaWords", "Sim.Quests", "Sim.TowerClasses", "Sim.SemanticBuffs", "Data.CursedWords", "Meta.WordMastery", "Meta.Talents", "Sim.Enemy" })
        {
            Type t = game.GetType("SticksAndStones." + tn, false);
            if (t == null) { sb.AppendLine("# missing " + tn); continue; }
            foreach (FieldInfo f in t.GetFields(F | BindingFlags.DeclaredOnly).Where(x => x.IsLiteral))
                sb.AppendLine(tn + "." + f.Name + "\t" + S(f.GetRawConstantValue()));
        }
        MethodInfo dw = T("Sim.WaveManager").GetMethod("DisplayWaveOf", F);
        foreach (int n in new[] { 8, 12, 15, 20, 25, 30, 33, 39 })
        {
            try { sb.AppendLine("DisplayWaveOf(" + n + ")\t" + S(dw.Invoke(null, new object[] { n }))); }
            catch (Exception e) { while (e.InnerException != null) e = e.InnerException; sb.AppendLine("DisplayWaveOf(" + n + ")\tERROR " + e.Message); }
        }
        File.WriteAllText(Path.Combine(outDir, "consts.txt"), sb.ToString(), new UTF8Encoding(false));

        int errs = 0;
        using (var w1 = new StreamWriter(Path.Combine(outDir, "wordrule.tsv"), false, new UTF8Encoding(false)))
        using (var w2 = new StreamWriter(Path.Combine(outDir, "starter.tsv"), false, new UTF8Encoding(false)))
        {
            w1.NewLine = w2.NewLine = "\n";
            foreach (string lv in levels.Where(x => x.Trim().Length > 0))
            {
                string up = lv.Trim().ToUpperInvariant();
                int seed = (int)seedM.Invoke(null, new object[] { up });
                object lm = forM.Invoke(null, new object[] { up });
                seedWord.SetValue(null, up); ctxSeed.SetValue(null, seed);
                cacheF.SetValue(null, lm); cacheW.SetValue(null, up); has.SetValue(null, true);
                foreach (string wd in words)
                {
                    string cand = wd.Trim(); if (cand.Length == 0) continue;
                    // The game passes spelled words to WordRuleFail in lower case (its required-letter test depends on it).
                    string low = cand.ToLowerInvariant();
                    try { w1.WriteLine(lv + "\t" + low + "\t" + ((string)fail.Invoke(null, new object[] { low }) ?? "")); }
                    catch (Exception e) { while (e.InnerException != null) e = e.InnerException; if (errs++ < 5) Console.WriteLine("WordRuleFail " + lv + "/" + cand + ": " + e.Message); }
                    try { w2.WriteLine(lv + "\t" + low + "\t" + ((bool)starter.Invoke(lm, new object[] { low }) ? "1" : "0")); }
                    catch (Exception e) { while (e.InnerException != null) e = e.InnerException; if (errs++ < 5) Console.WriteLine("Starter " + lv + "/" + cand + ": " + e.Message); }
                }
            }
        }
        Console.WriteLine("done, " + errs + " errors");
        return 0;
    }
}
