//! Run on both revisions with the same release profile and machine.
use pemu_introspect::lvgl::{Prune, UiNode, UiTree};
use std::{hint::black_box, time::Instant};

fn tree(n: usize) -> UiTree {
    let mut tree = UiTree::default();
    for i in 0..n {
        // A screen of repeated 16-level branches. Every address and ref is unique.
        let parent = if i == 0 {
            0
        } else if i % 16 == 1 {
            1
        } else {
            i
        };
        if parent != 0 {
            tree.nodes[parent - 1].children.push(i as u32 + 1);
        }
        tree.nodes.push(UiNode {
            obj: i as u32 + 1,
            parent: parent as u32,
            depth: if i == 0 { 0 } else { ((i - 1) % 16 + 1) as u32 },
            reference: format!("e{}", i + 1),
            class: "label".into(),
            text: Some(i.to_string()),
            w: 16,
            h: 16,
            ..Default::default()
        });
    }
    tree
}

fn median(mut f: impl FnMut()) -> u128 {
    f();
    let mut times = [0; 9];
    for t in &mut times {
        let start = Instant::now();
        f();
        *t = start.elapsed().as_nanos();
    }
    times.sort_unstable();
    times[4]
}

fn main() {
    for n in [64, 512, 4096] {
        let t = tree(n);
        let refs: Vec<_> = (1..=n).map(|i| format!("e{i}")).collect();
        let lookup = median(|| {
            for name in &refs {
                black_box(black_box(&t).node(black_box(name)).unwrap());
            }
        });
        let render = median(|| {
            black_box(black_box(&t).render(Prune::Semantic, true));
        });
        println!(
            "{n} objects, lookup batch {lookup} ns, render {render} ns, {} bytes",
            t.render(Prune::Semantic, true).len()
        );
    }
}
