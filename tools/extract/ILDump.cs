// Minimal IL lister, used to confirm how the game turns data-file numbers into the numbers it shows.
// Reads the game folder only.
//
//   ILDump.exe <managedDir> refs <memberName> [...]     methods that reference a field or method by name
//   ILDump.exe <managedDir> dump <Type::Method> [...]   IL of the named methods (Type is matched by suffix)
//   ILDump.exe <managedDir> all <outFile>               every type: fields, then the IL of every method
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Reflection.Emit;
using System.Text;

static class ILDump
{
    const BindingFlags F = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance | BindingFlags.DeclaredOnly;
    static readonly Dictionary<short, OpCode> Ops = typeof(OpCodes).GetFields(BindingFlags.Public | BindingFlags.Static)
        .Select(f => (OpCode)f.GetValue(null)).ToDictionary(o => o.Value, o => o);

    static IEnumerable<MethodBase> Methods(Type t)
    {
        foreach (MethodBase m in t.GetMethods(F)) yield return m;
        foreach (MethodBase m in t.GetConstructors(F)) yield return m;
    }
    static Type[] Types(Assembly a)
    {
        try { return a.GetTypes(); }
        catch (ReflectionTypeLoadException e) { return e.Types.Where(x => x != null).ToArray(); }
    }

    static string Name(MemberInfo m)
    {
        if (m == null) return "?";
        string owner = m.DeclaringType != null ? m.DeclaringType.Name + "." : "";
        return owner + m.Name;
    }

    static List<string> Disasm(MethodBase m, out HashSet<string> refs)
    {
        var lines = new List<string>(); refs = new HashSet<string>();
        MethodBody body; try { body = m.GetMethodBody(); } catch { return lines; }
        if (body == null) return lines;
        byte[] il = body.GetILAsByteArray(); Module mod = m.Module;
        Type[] ta = m.DeclaringType != null && m.DeclaringType.IsGenericType ? m.DeclaringType.GetGenericArguments() : null;
        Type[] ma = m.IsGenericMethod ? m.GetGenericArguments() : null;
        int p = 0;
        while (p < il.Length)
        {
            int at = p; short code = il[p++];
            if (code == 0xFE) code = (short)(0xFE00 | il[p++]);
            OpCode op;
            if (!Ops.TryGetValue(code, out op)) { lines.Add(at.ToString("x4") + " ??"); continue; }
            string arg = "";
            switch (op.OperandType)
            {
                case OperandType.InlineNone: break;
                case OperandType.ShortInlineBrTarget: arg = (p + 1 + (sbyte)il[p]).ToString("x4"); p += 1; break;
                case OperandType.ShortInlineI: arg = ((sbyte)il[p]).ToString(); p += 1; break;
                case OperandType.ShortInlineVar: arg = il[p].ToString(); p += 1; break;
                case OperandType.InlineVar: arg = BitConverter.ToUInt16(il, p).ToString(); p += 2; break;
                case OperandType.InlineBrTarget: arg = (p + 4 + BitConverter.ToInt32(il, p)).ToString("x4"); p += 4; break;
                case OperandType.InlineI: arg = BitConverter.ToInt32(il, p).ToString(); p += 4; break;
                case OperandType.InlineI8: arg = BitConverter.ToInt64(il, p).ToString(); p += 8; break;
                case OperandType.ShortInlineR: arg = BitConverter.ToSingle(il, p).ToString("R"); p += 4; break;
                case OperandType.InlineR: arg = BitConverter.ToDouble(il, p).ToString("R"); p += 8; break;
                case OperandType.InlineString:
                    try { arg = "\"" + mod.ResolveString(BitConverter.ToInt32(il, p)) + "\""; } catch { arg = "str?"; }
                    p += 4; break;
                case OperandType.InlineSwitch:
                    int n = BitConverter.ToInt32(il, p); p += 4; int baseAt = p + 4 * n; var t = new List<string>();
                    for (int i = 0; i < n; i++) { t.Add((baseAt + BitConverter.ToInt32(il, p)).ToString("x4")); p += 4; }
                    arg = string.Join(",", t); break;
                default: // tokens
                    int tok = BitConverter.ToInt32(il, p); p += 4;
                    try
                    {
                        MemberInfo mi = mod.ResolveMember(tok, ta, ma);
                        arg = Name(mi); refs.Add(mi.Name);
                        var mb = mi as MethodBase;
                        if (mb != null) arg += "(" + string.Join(",", mb.GetParameters().Select(x => x.ParameterType.Name)) + ")";
                    }
                    catch { arg = "tok:" + tok.ToString("x8"); }
                    break;
            }
            lines.Add(at.ToString("x4") + " " + op.Name + (arg.Length > 0 ? " " + arg : ""));
        }
        return lines;
    }

    static int Main(string[] a)
    {
        Assembly game = Assembly.LoadFrom(Path.Combine(a[0], "Assembly-CSharp.dll"));
        Type[] types = Types(game);
        var o = new StringBuilder();
        if (a[1] == "all")
        {
            foreach (Type t in types.OrderBy(x => x.FullName))
            {
                o.AppendLine("######## " + t.FullName + (t.BaseType != null ? " : " + t.BaseType.Name : "") + (t.IsEnum ? " [enum]" : ""));
                FieldInfo[] fs; try { fs = t.GetFields(F); } catch { fs = new FieldInfo[0]; }
                foreach (FieldInfo f in fs)
                {
                    string tn; try { tn = f.FieldType.ToString(); } catch { tn = "?"; }
                    string val = "";
                    if (f.IsLiteral) { try { val = " = " + f.GetRawConstantValue(); } catch { } }
                    o.AppendLine("  field " + (f.IsStatic ? "static " : "") + tn + " " + f.Name + val);
                }
                foreach (MethodBase m in Methods(t))
                {
                    HashSet<string> refs; string ps;
                    try { ps = string.Join(", ", m.GetParameters().Select(x => x.ParameterType.Name + " " + x.Name)); } catch { ps = "?"; }
                    string rt = ""; var mi = m as MethodInfo; if (mi != null) { try { rt = mi.ReturnType.Name + " "; } catch { } }
                    o.AppendLine("==== " + (m.IsStatic ? "static " : "") + rt + t.FullName + "::" + m.Name + "(" + ps + ")");
                    foreach (string l in Disasm(m, out refs)) o.AppendLine(l);
                }
            }
            File.WriteAllText(a[2], o.ToString());
            Console.WriteLine(types.Length + " types written to " + a[2]);
            return 0;
        }
        if (a[1] == "refs")
        {
            var want = new HashSet<string>(a.Skip(2));
            foreach (Type t in types) foreach (MethodBase m in Methods(t))
            {
                HashSet<string> refs; Disasm(m, out refs);
                foreach (string w in want) if (refs.Contains(w)) o.AppendLine(w + "\t" + t.FullName + "::" + m.Name);
            }
        }
        else
        {
            foreach (string spec in a.Skip(2))
            {
                string[] parts = spec.Split(new[] { "::" }, StringSplitOptions.None);
                foreach (Type t in types.Where(x => x.FullName != null && (x.FullName.EndsWith("." + parts[0]) || x.FullName.EndsWith("+" + parts[0]) || x.FullName == parts[0])))
                    foreach (MethodBase m in Methods(t).Where(x => x.Name == parts[1]))
                    {
                        HashSet<string> refs;
                        o.AppendLine("==== " + t.FullName + "::" + m.Name + "(" + string.Join(", ", m.GetParameters().Select(x => x.ParameterType.Name + " " + x.Name)) + ")");
                        foreach (string l in Disasm(m, out refs)) o.AppendLine(l);
                    }
            }
        }
        Console.Write(o.ToString());
        return 0;
    }
}
