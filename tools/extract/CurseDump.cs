// Cursed-word data from the installed game's own code: the curse value of each word in
// cursed_words.txt, the text of each curse penalty, and (where the code runs outside Unity) the
// preview definition. Reads the game folder only.
//
//   CurseDump.exe <managedDir> <streamingAssetsDir> <outDir>     -> <outDir>/cursed.tsv
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;

static class CurseDump
{
    const BindingFlags F = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance;
    static string S(object v)
    {
        if (v == null) return "null";
        if (v is float) return ((float)v).ToString("R", CultureInfo.InvariantCulture);
        if (v is string) return (string)v;
        if (v is IEnumerable) return "[" + string.Join(",", ((IEnumerable)v).Cast<object>().Select(Obj)) + "]";
        return Convert.ToString(v, CultureInfo.InvariantCulture);
    }
    static string Obj(object o)
    {
        if (o == null) return "null";
        Type t = o.GetType();
        if (t.IsPrimitive || t.IsEnum || o is string) return S(o);
        return "{" + string.Join(";", t.GetFields(BindingFlags.Public | BindingFlags.Instance).Select(f => f.Name + "=" + S(f.GetValue(o)))) + "}";
    }
    static Exception Inner(Exception e) { while (e.InnerException != null) e = e.InnerException; return e; }

    static int Main(string[] a)
    {
        Assembly game = Assembly.LoadFrom(Path.Combine(a[0], "Assembly-CSharp.dll"));
        Type cw = game.GetType("SticksAndStones.Data.CursedWords", true), ce = game.GetType("SticksAndStones.Data.CurseEffect", true);
        string[] words = File.ReadAllLines(Path.Combine(a[1], "cursed_words.txt")).Select(x => x.Trim().ToLowerInvariant()).Where(x => x.Length > 0 && x[0] != '#').ToArray();
        FieldInfo wf = cw.GetField("_words", F);
        object set = Activator.CreateInstance(wf.FieldType);
        MethodInfo add = wf.FieldType.GetMethod("Add");
        foreach (string w in words) { add.Invoke(set, new object[] { w }); add.Invoke(set, new object[] { w.ToUpperInvariant() }); }
        wf.SetValue(null, set);

        var sb = new StringBuilder();
        foreach (object e in Enum.GetValues(ce))
        {
            try { sb.AppendLine("#effect\t" + e + "\t" + cw.GetMethod("EffectText", F).Invoke(null, new[] { e })); }
            catch (Exception x) { sb.AppendLine("#effect\t" + e + "\tERROR " + Inner(x).Message); }
        }
        foreach (FieldInfo f in cw.GetFields(F).Where(x => x.IsStatic && x.Name != "_words"))
        {
            try { sb.AppendLine("#const\t" + f.Name + "\t" + S(f.IsLiteral ? f.GetRawConstantValue() : f.GetValue(null))); }
            catch (Exception x) { sb.AppendLine("#const\t" + f.Name + "\tERROR " + Inner(x).Message); }
        }
        MethodInfo cv = cw.GetMethod("CurseValue", F), bud = cw.GetMethod("BudgetOf", F), prev = cw.GetMethod("MakePreviewDef", F);
        foreach (string w in words)
        {
            string line = w;
            foreach (string form in new[] { w.ToUpperInvariant() })
            {
                try { line += "\t" + S(cv.Invoke(null, new object[] { form })); } catch (Exception x) { line += "\tERROR " + Inner(x).Message; }
                try { line += "\t" + S(bud.Invoke(null, new object[] { form })); } catch (Exception x) { line += "\tERROR " + Inner(x).Message; }
                try { line += "\t" + Obj(prev.Invoke(null, new object[] { form })); } catch (Exception x) { line += "\tERROR " + Inner(x).GetType().Name + " " + Inner(x).Message; }
            }
            sb.AppendLine(line);
        }
        Directory.CreateDirectory(a[2]);
        File.WriteAllText(Path.Combine(a[2], "cursed.tsv"), sb.ToString(), new UTF8Encoding(false));
        Console.WriteLine(words.Length + " cursed words");
        return 0;
    }
}
