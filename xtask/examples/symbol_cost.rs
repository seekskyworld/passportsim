//! Measure a batch of real ELF lookups. ELF parsing is outside the timed region.
use pemu_loader::elf::ElfInfo;
use std::{hint::black_box, time::Instant};

fn main() {
    for path in std::env::args().skip(1) {
        let data = std::fs::read(&path).unwrap();
        let table = ElfInfo::parse(&data).unwrap().symbols;
        let addresses: Vec<_> = table
            .iter()
            .filter(|s| s.is_defined() && s.size > 0)
            .map(|s| s.addr)
            .collect();
        let mut times = [0; 9];
        let mut hits = 0;
        for t in &mut times {
            let start = Instant::now();
            hits = addresses
                .iter()
                .map(|&addr| black_box(table.covering(addr)).len())
                .sum::<usize>();
            *t = start.elapsed().as_nanos();
        }
        times.sort_unstable();
        println!(
            "{path}: {} lookups, {hits} hits, {} ns",
            addresses.len(),
            times[4]
        );
    }
}
