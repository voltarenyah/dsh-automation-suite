// Renders a network's rungs as text a reader (human or model) can follow.
//
// WHY TEXT AND NOT A PICTURE
// --------------------------
// A model reads text far more reliably than ASCII art, and an ASCII ladder drawing falls apart on
// networks with 34 contacts in series (a real shape in this project). The layout below keeps the
// two facts that make LAD readable — which coil is written, and which combination of conditions
// reaches it — and states them once per path, so nothing depends on column alignment:
//
//   NW 4  "Step 11 : Open VOC Door"
//     (S) G.%X2   <-  Disable_VocDoorFunction
//     (S) G.%X2   <-  Mvt_VocDoor_DN.FullOpen AND NOT Manu_Loading
//     (R) G.%X11  <-  Mvt_VocDoor_DN.FullOpen
//
// Several lines for one coil mean the conditions are alternatives (OR), which is exactly how a
// parallel branch behaves and how the resolver in SeriesParallelReducer discovered them.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Xml.Linq;

namespace EngineeringGraph.Engine;

internal static class LadderText
{
    /// <summary>
    /// The notation version stored next to every rung view.
    ///
    /// 2 = the box/call section (pins, instance, enable condition) exists. Databases ingested
    /// before it carry no marker at all, and their stored text cannot show a call's pins — the
    /// reader needs to know that a re-ingest, not a re-read, is what is missing.
    /// </summary>
    internal const string ViewVersion = "2";

    /// <summary>Rung text for every network of a block, keyed by CompileUnit id.</summary>
    internal static IReadOnlyDictionary<string, string> GetByCompileUnitId(string xml)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(xml))
        {
            return result;
        }

        XDocument document;
        try
        {
            document = XDocument.Parse(xml);
        }
        catch
        {
            return result;
        }

        foreach (XElement unit in document.Descendants().Where(element => element.Name.LocalName == "SW.Blocks.CompileUnit"))
        {
            XElement? flgNet = unit.Descendants().FirstOrDefault(element => element.Name.LocalName == "FlgNet");
            if (flgNet == null)
            {
                continue;
            }

            string compileUnitId = unit.Attribute("ID")?.Value?.Trim() ?? string.Empty;
            if (compileUnitId.Length == 0)
            {
                continue;
            }

            FlgNetworkGraph graph = FlgNetworkGraph.Build(flgNet);
            string text = Render(graph, SeriesParallelReducer.Reduce(graph));
            if (text.Length > 0)
            {
                result[compileUnitId] = text;
            }
        }

        return result;
    }

    /// <summary>Renders one network. Empty when the network has neither a coil nor a path.</summary>
    internal static string Render(FlgNetworkGraph graph, RungModel rung)
    {
        if (!rung.IsStructured)
        {
            return string.Empty;
        }

        var builder = new StringBuilder();

        foreach (RungCoil coil in rung.Coils)
        {
            string target = coil.Operand ?? coil.ElementId;
            string marker = Marker(coil.Kind, coil.Negated);
            foreach (RungPath path in coil.Paths)
            {
                builder.Append("  ").Append(marker).Append(' ').Append(target)
                    .Append("   <-  ").Append(RungModel.ConditionOf(path))
                    .Append('\n');
            }
        }

        // Paths that end without a coil: EN chains, alarm wiring, empty branches. They are part of
        // the network's meaning, so they are listed rather than dropped. A path that ends at a box
        // or a call is skipped here: the box section below prints that box, its pins and the same
        // condition, so repeating it as "(no coil)" only made the network look unreadable.
        foreach (RungPath path in rung.OpenEnds)
        {
            if (EndsAtBox(graph, path))
            {
                continue;
            }

            builder.Append("  --").Append(" (no coil)   <-  ").Append(RungModel.ConditionOf(path)).Append('\n');
        }

        // A box or a call is opaque on a rung line ("[G7_Management]"), which says that something
        // runs but not what it does or on which instance. List the boxes with their pin wiring so a
        // network made only of a call is readable instead of being "two lines and no coil".
        var boxes = new List<FlgElement>();
        foreach (FlgElement element in graph.Elements)
        {
            if (element.Kind is FlgElementKind.Box or FlgElementKind.Call)
            {
                boxes.Add(element);
            }
        }

        if (boxes.Count > 0)
        {
            builder.Append("  Boxes (instruction or call, with the operands on its pins):\n");
            boxes.Sort((left, right) => left.Order.CompareTo(right.Order));
            foreach (FlgElement box in boxes)
            {
                builder.Append("    ").Append(graph.BoxPinLine(box.Id));
                string? enable = EnablingCondition(rung, box.Id);
                if (enable != null)
                {
                    builder.Append("   <-  ").Append(enable);
                }

                builder.Append('\n');
            }
        }

        return builder.ToString().TrimEnd('\n');
    }

    /// <summary>
    /// True when the path terminates at an instruction box or a block call — the case the box
    /// section describes in full.
    /// </summary>
    private static bool EndsAtBox(FlgNetworkGraph graph, RungPath path)
    {
        if (path.TerminalKind is FlgElementKind.Box or FlgElementKind.Call)
        {
            return true;
        }

        if (path.TerminalElementId == null)
        {
            return false;
        }

        FlgElement? terminal = graph.Find(path.TerminalElementId);
        return terminal is { Kind: FlgElementKind.Box or FlgElementKind.Call };
    }

    /// <summary>
    /// What has to be true for a box to run: the steps of the path in front of it, joined by AND
    /// (OR over paths, because several paths reaching the box are alternatives).
    /// Returns null when the box hangs directly off the power rail.
    /// </summary>
    private static string? EnablingCondition(RungModel rung, string elementId)
    {
        var paths = new List<RungPath>();
        foreach (RungCoil coil in rung.Coils)
        {
            paths.AddRange(coil.Paths);
        }

        paths.AddRange(rung.OpenEnds);

        var conditions = new List<string>();
        foreach (RungPath path in paths)
        {
            for (int index = 0; index < path.Steps.Count; index++)
            {
                if (!string.Equals(path.Steps[index].ElementId, elementId, StringComparison.Ordinal))
                {
                    continue;
                }

                string text = PrefixCondition(path, index);
                if (text.Length > 0 && !conditions.Contains(text))
                {
                    conditions.Add(text);
                }

                break;
            }
        }

        if (conditions.Count == 0)
        {
            return null;
        }

        if (conditions.Count == 1)
        {
            return conditions[0];
        }

        // Alternatives are bracketed so the "OR" cannot be misread against an "AND" inside one
        // alternative; the coil lines avoid this by printing one line per alternative.
        var bracketed = new List<string>(conditions.Count);
        foreach (string condition in conditions)
        {
            bracketed.Add(condition.Contains(" AND ", StringComparison.Ordinal) ? "(" + condition + ")" : condition);
        }

        return string.Join(" OR ", bracketed);
    }

    /// <summary>The steps before <paramref name="count"/> as an AND chain, the same notation a coil uses.</summary>
    private static string PrefixCondition(RungPath path, int count)
    {
        if (count == 0)
        {
            return string.Empty;
        }

        var terms = new List<string>(count);
        for (int index = 0; index < count; index++)
        {
            RungStep step = path.Steps[index];
            string name = RungModel.StepName(step);
            terms.Add(step.Negated ? "NOT " + name : name);
        }

        return string.Join(" AND ", terms);
    }

    private static string Marker(FlgElementKind kind, bool negated)
    {
        string marker = kind switch
        {
            FlgElementKind.SetCoil => "(S)",
            FlgElementKind.ResetCoil => "(R)",
            _ => "(=)"
        };

        return negated ? "(/)" + marker : marker;
    }
}
