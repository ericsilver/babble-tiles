// Quest data from the installed game's own code: which quest kinds exist, which pool each is in,
// their targets and titles, which level rules stop a quest from being offered, and, for every word
// given, how far the game's own Quests.OnWordFormed advances each word-based quest.
// Reads the game folder only.
//
//   QuestDump.exe <managedDir> <streamingAssetsDir> <wordsFile> <extractDir> <checkDir>
//     -> <extractDir>/quests.tsv      one line per quest kind, plus #elig lines
//     -> <checkDir>/questcheck.tsv    word, then one progress number per checked quest
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;

static class QuestDump
{
    const BindingFlags F = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance;
    static Exception Inner(Exception e) { while (e.InnerException != null) e = e.InnerException; return e; }

    static void Set(Type t, object o, string field, object v)
    {
        FieldInfo f = t.GetField(field, F);
        if (f == null) throw new Exception("LevelMods has no field " + field);
        Type ft = f.FieldType;
        if (ft == typeof(bool)) f.SetValue(o, Convert.ToInt32(v) != 0);
        else if (ft == typeof(char)) f.SetValue(o, Convert.ToChar(v));
        else if (ft.IsEnum) f.SetValue(o, Enum.ToObject(ft, Convert.ToInt32(v)));
        else f.SetValue(o, Convert.ChangeType(v, ft, CultureInfo.InvariantCulture));
    }

    static int Main(string[] a)
    {
        Assembly game = Assembly.LoadFrom(Path.Combine(a[0], "Assembly-CSharp.dll"));
        Type qsT = game.GetType("SticksAndStones.Sim.Quests", true);
        Type qT = qsT.GetNestedType("Quest", F), kindT = qsT.GetNestedType("Kind", F), stateT = qsT.GetNestedType("State", F);
        Type lmT = game.GetType("SticksAndStones.Meta.LevelMods", true), diffT = game.GetType("SticksAndStones.Meta.Difficulty", true);
        Type cwT = game.GetType("SticksAndStones.Data.CursedWords", true);

        // The cursed list normally loads through Unity; fill it from the same file.
        string[] cursed = File.ReadAllLines(Path.Combine(a[1], "cursed_words.txt")).Select(x => x.Trim().ToLowerInvariant()).Where(x => x.Length > 0 && x[0] != '#').ToArray();
        FieldInfo wf = cwT.GetField("_words", F);
        object set = Activator.CreateInstance(wf.FieldType);
        MethodInfo add = wf.FieldType.GetMethod("Add");
        foreach (string w in cursed) add.Invoke(set, new object[] { w });
        wf.SetValue(null, set);

        FieldInfo fKind = qT.GetField("kind", F), fMajor = qT.GetField("major", F), fProg = qT.GetField("progress", F), fTarget = qT.GetField("target", F);
        FieldInfo fLetter = qT.GetField("letter", F), fWord = qT.GetField("word", F), fVariant = qT.GetField("variant", F), fState = qT.GetField("state", F);
        MethodInfo make = qsT.GetMethod("MakeQuest", F), title = qsT.GetMethod("Title", F), formed = qsT.GetMethod("OnWordFormed", F);
        Array majorKinds = (Array)qsT.GetField("MajorKinds", F).GetValue(null), minorKinds = (Array)qsT.GetField("MinorKinds", F).GetValue(null);
        var majors = new HashSet<int>(majorKinds.Cast<object>().Select(x => (int)x));
        var minors = new HashSet<int>(minorKinds.Cast<object>().Select(x => (int)x));
        FieldInfo fDiff = lmT.GetField("Difficulty", F);
        Array diffs = Enum.GetValues(diffT);

        var sb = new StringBuilder();
        sb.AppendLine("#consts\t" + string.Join("\t", qsT.GetFields(F).Where(x => x.IsLiteral).Select(x => x.Name + "=" + x.GetRawConstantValue())));
        sb.AppendLine("#minorStatWeights\t" + string.Join("\t", ((IEnumerable)qsT.GetField("MinorStatWeights", F).GetValue(null)).Cast<object>().Select(x => x.ToString())));
        sb.AppendLine("#goalWords\t" + string.Join(" ", (string[])qsT.GetField("EightLetterWords", F).GetValue(null)));
        sb.AppendLine("#definitionFallback\t" + string.Join(" ", (string[])qsT.GetField("DefinitionWordsFallback", F).GetValue(null)));
        sb.AppendLine("#kind\tname\tpool\tminorTarget\tmajorTargetByTier\ttitle");
        var rng = new Random(1);
        foreach (object k in Enum.GetValues(kindT))
        {
            int id = (int)k;
            string pool = (majors.Contains(id) ? "major" : "") + (majors.Contains(id) && minors.Contains(id) ? "+" : "") + (minors.Contains(id) ? "minor" : "");
            if (pool == "") pool = "unused";
            string minorTarget = "", ttl = "";
            var byTier = new List<string>();
            try
            {
                object lm = Activator.CreateInstance(lmT);
                object q = make.Invoke(null, new object[] { k, false, lm, rng });
                if (q != null) { minorTarget = fTarget.GetValue(q).ToString(); ttl = (string)title.Invoke(null, new[] { q }); }
            }
            catch (Exception x) { minorTarget = "ERROR " + Inner(x).GetType().Name; }
            foreach (object d in diffs)
            {
                try
                {
                    object lm = Activator.CreateInstance(lmT);
                    fDiff.SetValue(lm, d);
                    object q = make.Invoke(null, new object[] { k, true, lm, rng });
                    byTier.Add(q == null ? "-" : fTarget.GetValue(q).ToString());
                    if (ttl == "" && q != null) ttl = (string)title.Invoke(null, new[] { q });
                }
                catch (Exception x) { byTier.Add("ERROR " + Inner(x).GetType().Name); }
            }
            sb.AppendLine(id + "\t" + k + "\t" + pool + "\t" + minorTarget + "\t" + string.Join(",", byTier) + "\t" + ttl);
        }
        // Which level rules stop a quest from being offered: Quests.EligibleKind with one rule set at a time.
        MethodInfo elig = qsT.GetMethod("EligibleKind", F);
        var cases = new List<Tuple<string, Action<object>>>();
        Func<string, object, Tuple<string, Action<object>>> one = (name, val) => Tuple.Create(name + "=" + val, (Action<object>)(lm => Set(lmT, lm, name, val)));
        foreach (string b in new[] { "LetterExhaustion", "NoOnePointConsonants", "UniqueRackLetters", "ForbidDoubleLetter", "RequireDoubleLetter", "OneVowelPerRound",
                                     "WordsStartVowel", "WordsEndVowel", "WordsStartConsonant", "WordsEndConsonant", "OneModPerTower" }) cases.Add(one(b, 1));
        foreach (int v in new[] { 4, 5, 6, 7 }) cases.Add(one("MinWordLen", v));
        cases.Add(one("MinScrabbleSum", 8)); cases.Add(one("ValuableLettersRequired", 1)); cases.Add(one("ModdedTowerLimit", 3));
        foreach (char c in "AEYBQ") cases.Add(one("RequiredLetter", c));
        foreach (string pair in new[] { "WordsStartVowel+WordsEndConsonant", "WordsStartConsonant+WordsEndVowel", "WordsStartConsonant+WordsEndConsonant", "WordsStartVowel+WordsEndVowel" })
        {
            string[] ab = pair.Split('+');
            cases.Add(Tuple.Create(pair, (Action<object>)(lm => { Set(lmT, lm, ab[0], 1); Set(lmT, lm, ab[1], 1); })));
        }
        Func<object, string> eligRow = lm => string.Join("", Enum.GetValues(kindT).Cast<object>().Select(k =>
        {
            try { return (bool)elig.Invoke(null, new object[] { k, lm }) ? "1" : "0"; } catch (Exception) { return "?"; }
        }));
        string baseRow = eligRow(Activator.CreateInstance(lmT));
        sb.AppendLine("#elig\tdefault\t" + baseRow);
        foreach (var c in cases)
        {
            object lm = Activator.CreateInstance(lmT);
            c.Item2(lm);
            sb.AppendLine("#elig\t" + c.Item1 + "\t" + eligRow(lm));
        }
        Directory.CreateDirectory(a[3]); Directory.CreateDirectory(a[4]);
        File.WriteAllText(Path.Combine(a[3], "quests.tsv"), sb.ToString(), new UTF8Encoding(false));

        // Ground truth: one live quest of each checked kind, a target that is never reached (so
        // nothing calls into Unity), then the game's own OnWordFormed for each word.
        // Letter quests are checked with one letter each from the four pools.
        var spec = new List<Tuple<int, char, string>>();
        foreach (int k in new[] { 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23, 24, 31, 33 }) spec.Add(Tuple.Create(k, '\0', (string)null));
        spec.Add(Tuple.Create(1, 'Q', (string)null)); spec.Add(Tuple.Create(2, 'Y', (string)null));
        spec.Add(Tuple.Create(3, 'D', (string)null)); spec.Add(Tuple.Create(4, 'E', (string)null));
        spec.Add(Tuple.Create(25, '\0', "elephant")); spec.Add(Tuple.Create(28, '\0', "water"));
        FieldInfo fActive = qsT.GetField("_active", F);
        IList active = (IList)fActive.GetValue(null);
        active.Clear();
        var live = new List<object>();
        foreach (var s in spec)
        {
            object q = Activator.CreateInstance(qT);
            fKind.SetValue(q, Enum.ToObject(kindT, s.Item1));
            fTarget.SetValue(q, 1 << 30);
            fState.SetValue(q, Enum.ToObject(stateT, 0));
            if (s.Item2 != '\0') fLetter.SetValue(q, s.Item2);
            if (s.Item3 != null) fWord.SetValue(q, s.Item3);
            if (s.Item1 == 22) fVariant.SetValue(q, 1);   // MakeQuest always sets variant 1
            active.Add(q); live.Add(q);
        }
        var outp = new StringBuilder();
        outp.AppendLine("#word\t" + string.Join("\t", spec.Select(s => s.Item1 + (s.Item2 != '\0' ? ":" + s.Item2 : "") + (s.Item3 != null ? ":" + s.Item3 : ""))));
        int n = 0, errors = 0;
        var arg = new object[1];
        foreach (string raw in File.ReadLines(a[2]))
        {
            string w = raw.Trim().ToLowerInvariant();
            if (w.Length == 0 || w[0] == '#') continue;
            foreach (object q in live) fProg.SetValue(q, 0);
            try { arg[0] = w; formed.Invoke(null, arg); }
            catch (Exception x) { errors++; if (errors < 5) Console.WriteLine(w + ": " + Inner(x)); continue; }
            outp.Append(w);
            foreach (object q in live) outp.Append('\t').Append(fProg.GetValue(q));
            outp.Append('\n');
            n++;
        }
        active.Clear();
        File.WriteAllText(Path.Combine(a[4], "questcheck.tsv"), outp.ToString(), new UTF8Encoding(false));
        Console.WriteLine(n + " words checked against " + spec.Count + " quests, " + errors + " errors");
        return errors == 0 ? 0 : 1;
    }
}
