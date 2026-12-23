use crate::data::{Dataset, Definition};
use crate::methods;

struct Style {
    label: &'static str,
    write: fn(&Definition) -> String,
    names_server: bool,
}

const STYLES: &[Style] = &[
    Style {
        label: "`create_event`",
        write: |t| t.name.clone(),
        names_server: false,
    },
    Style {
        label: "`calendar__create_event`",
        write: |t| format!("{}__{}", t.server, t.name),
        names_server: true,
    },
    Style {
        label: "`mcp__calendar__create_event`",
        write: |t| format!("mcp__{}__{}", t.server, t.name),
        names_server: true,
    },
    Style {
        label: "`create event`",
        write: |t| parts(t).join(" "),
        names_server: false,
    },
    Style {
        label: "`createEvent`",
        write: camel,
        names_server: false,
    },
];

fn parts(tool: &Definition) -> Vec<String> {
    let mut parts = vec![String::new()];
    let mut before = '_';
    for c in tool.name.chars() {
        let edge = !c.is_alphanumeric() || (c.is_uppercase() && before.is_lowercase());
        if edge && !parts[parts.len() - 1].is_empty() {
            parts.push(String::new());
        }
        if c.is_alphanumeric() {
            let last = parts.len() - 1;
            parts[last].extend(c.to_lowercase());
        }
        before = c;
    }
    parts
}

fn camel(tool: &Definition) -> String {
    let mut out = String::new();
    for (i, part) in parts(tool).iter().enumerate() {
        let mut letters = part.chars();
        match letters.next() {
            Some(first) if i > 0 => out.extend(first.to_uppercase().chain(letters)),
            _ => out.push_str(part),
        }
    }
    out
}

pub fn report(set: &Dataset) {
    println!("\n### Looking a tool up by its name\n");
    println!(
        "The tool is the first result, % of the {} tools of {}.\n",
        set.tools.len(),
        set.name
    );
    let heads: Vec<&str> = STYLES.iter().map(|s| s.label).collect();
    println!(
        "| Method | {} |\n|---|{}",
        heads.join(" | "),
        "---:|".repeat(heads.len())
    );
    for (name, build) in methods::all() {
        let search = build(&set.tools);
        let cells: Vec<String> = STYLES
            .iter()
            .map(|style| {
                let is_right = |tool: &&Definition| {
                    search(&(style.write)(tool)).first().is_some_and(|i| {
                        let found = &set.tools[*i];
                        found.name == tool.name
                            && (!style.names_server || found.server == tool.server)
                    })
                };
                let right = set.tools.iter().filter(is_right).count();
                format!("{:.1}", 100.0 * right as f64 / set.tools.len() as f64)
            })
            .collect();
        println!("| {name} | {} |", cells.join(" | "));
    }
}

pub fn context(set: &Dataset) {
    let size = |t: &Definition| {
        serde_json::json!({ "name": t.name, "description": t.description, "inputSchema": t.schema })
            .to_string()
            .len()
    };
    let all: usize = set.tools.iter().map(size).sum();
    let search = methods::toolcue(&set.tools);
    let sent: usize = set
        .requests
        .iter()
        .map(|r| {
            search(&r.text)
                .iter()
                .take(5)
                .map(|i| size(&set.tools[*i]))
                .sum::<usize>()
        })
        .sum();
    println!(
        "\n### What goes to the model\n\nAll {} definitions of {}: {} KB. The first 5 results of a search: {:.1} KB on average.",
        set.tools.len(),
        set.name,
        all / 1000,
        sent as f64 / set.requests.len() as f64 / 1000.0
    );
}
