//! Symbol tables of app, bootloader and ROM ELFs, local symbols included: looked up by name for
//! HLE binding, and by address for the magic-range proof and tripwires.

use std::collections::BTreeMap;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum SymKind {
    /// `STT_NOTYPE` and anything not listed.
    NoType,
    Func,
    Object,
    Section,
    File,
    Tls,
}

/// The order is the preference of [`SymbolTable::lookup`].
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum SymBind {
    Global,
    Weak,
    Local,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum SymSection {
    Undefined,
    Absolute,
    Common,
    Index(usize),
    /// Reserved or processor-specific section index.
    Other,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Symbol {
    pub name: String,
    pub addr: u32,
    pub size: u32,
    pub kind: SymKind,
    pub bind: SymBind,
    pub section: SymSection,
}

impl Symbol {
    /// A zero-size symbol covers nothing.
    pub fn covers(&self, addr: u32) -> bool {
        addr.wrapping_sub(self.addr) < self.size && addr >= self.addr
    }

    pub fn is_defined(&self) -> bool {
        self.section != SymSection::Undefined
    }
}

/// Local symbols stay in, so one name can map to several symbols.
#[derive(Clone, Debug, Default)]
pub struct SymbolTable {
    syms: Vec<Symbol>,
    /// Indexes of defined symbols, sorted by address, then table order.
    by_addr: Vec<usize>,
    by_name: BTreeMap<String, Vec<usize>>,
    /// Nonempty symbols in address order, paired with the greatest exclusive
    /// end seen so far. A large symbol only extends searches where it can overlap.
    ranges: Vec<(usize, u64)>,
}

impl SymbolTable {
    pub fn new(syms: Vec<Symbol>) -> SymbolTable {
        let mut by_addr: Vec<usize> = (0..syms.len()).filter(|&i| syms[i].is_defined()).collect();
        by_addr.sort_by_key(|&i| (syms[i].addr, i));
        let mut by_name: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        for (i, s) in syms.iter().enumerate() {
            by_name.entry(s.name.clone()).or_default().push(i);
        }
        let mut reach = 0;
        let mut ranges = Vec::new();
        for &i in &by_addr {
            let s = &syms[i];
            if s.size != 0 {
                reach = reach.max(u64::from(s.addr) + u64::from(s.size));
                ranges.push((i, reach));
            }
        }
        SymbolTable {
            syms,
            by_addr,
            by_name,
            ranges,
        }
    }

    pub fn len(&self) -> usize {
        self.syms.len()
    }

    pub fn is_empty(&self) -> bool {
        self.syms.is_empty()
    }

    pub fn iter(&self) -> std::slice::Iter<'_, Symbol> {
        self.syms.iter()
    }

    /// Defined or not, in table order.
    pub fn named<'a>(&'a self, name: &str) -> impl Iterator<Item = &'a Symbol> + 'a {
        self.by_name
            .get(name)
            .into_iter()
            .flatten()
            .map(move |&i| &self.syms[i])
    }

    /// The defined symbol with this name: global before weak before local, then table order.
    pub fn lookup(&self, name: &str) -> Option<&Symbol> {
        self.named(name)
            .filter(|s| s.is_defined())
            .min_by_key(|s| s.bind)
    }

    pub fn addr_of(&self, name: &str) -> Option<u32> {
        self.lookup(name).map(|s| s.addr)
    }

    /// Defined symbols whose address is exactly `addr`, in table order.
    pub fn at(&self, addr: u32) -> impl Iterator<Item = &Symbol> + '_ {
        let start = self.by_addr.partition_point(|&i| self.syms[i].addr < addr);
        self.by_addr[start..]
            .iter()
            .map(|&i| &self.syms[i])
            .take_while(move |s| s.addr == addr)
    }

    /// Defined symbols with a non-zero size that cover `addr`, in address order.
    pub fn covering(&self, addr: u32) -> Vec<&Symbol> {
        self.overlapping(addr, u64::from(addr) + 1)
    }

    /// Defined symbols with a non-zero size that overlap `[start, end)`, in address order.
    pub fn overlapping(&self, start: u32, end: u64) -> Vec<&Symbol> {
        let start = u64::from(start);
        if start >= end {
            return Vec::new();
        }
        let upper = self
            .ranges
            .partition_point(|&(i, _)| u64::from(self.syms[i].addr) < end);
        let mut out = Vec::new();
        for &(i, reach) in self.ranges[..upper].iter().rev() {
            if reach <= start {
                break;
            }
            let s = &self.syms[i];
            if u64::from(s.addr) + u64::from(s.size) > start {
                out.push(s);
            }
        }
        out.reverse();
        out
    }

    /// Defined symbols of any size whose address lies in `[start, end)`, in address order.
    pub fn in_range(&self, start: u32, end: u64) -> impl Iterator<Item = &Symbol> + '_ {
        let lo = self.by_addr.partition_point(|&i| self.syms[i].addr < start);
        self.by_addr[lo..]
            .iter()
            .map(|&i| &self.syms[i])
            .take_while(move |s| u64::from(s.addr) < end)
    }

    /// Prefers global over weak over local.
    pub fn func_at(&self, addr: u32) -> Option<&Symbol> {
        self.covering(addr)
            .into_iter()
            .filter(|s| s.kind == SymKind::Func)
            .min_by_key(|s| s.bind)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sym(name: &str, addr: u32, size: u32, kind: SymKind, bind: SymBind) -> Symbol {
        Symbol {
            name: name.to_string(),
            addr,
            size,
            kind,
            bind,
            section: SymSection::Index(1),
        }
    }

    fn table() -> SymbolTable {
        let mut undef = sym("ext", 0, 0, SymKind::NoType, SymBind::Global);
        undef.section = SymSection::Undefined;
        SymbolTable::new(vec![
            sym("helper", 0x100, 0x10, SymKind::Func, SymBind::Local),
            sym("helper", 0x200, 0x10, SymKind::Func, SymBind::Local),
            sym("helper", 0x300, 0x08, SymKind::Func, SymBind::Global),
            sym("big", 0x080, 0x400, SymKind::Object, SymBind::Global),
            sym("marker", 0x110, 0, SymKind::NoType, SymBind::Global),
            undef,
        ])
    }

    #[test]
    fn lookup_prefers_global_and_keeps_locals() {
        let t = table();
        assert_eq!(t.named("helper").count(), 3);
        assert_eq!(t.addr_of("helper"), Some(0x300));
        assert_eq!(t.lookup("ext"), None);
        assert_eq!(t.named("ext").count(), 1);
    }

    #[test]
    fn interval_queries_match_a_full_scan_including_aliases_and_empty_ranges() {
        let mut seed = 17u32;
        let mut next = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed
        };
        for base in [0, 0x4000_0000, u32::MAX - 255] {
            let mut symbols = Vec::new();
            for i in 0..128 {
                let mut s = sym(
                    &i.to_string(),
                    base + (next() >> 26),
                    next() >> 27,
                    SymKind::Func,
                    SymBind::Local,
                );
                if i % 7 == 0 {
                    s.section = SymSection::Undefined;
                }
                symbols.push(s);
            }
            let t = SymbolTable::new(symbols);
            for offset in 0..=96u32 {
                let start = base + offset;
                for len in [0, 1, 2, 15, 255] {
                    let end = u64::from(start) + len;
                    let mut want: Vec<_> = t
                        .iter()
                        .filter(|s| {
                            s.is_defined()
                                && s.size > 0
                                && u64::from(s.addr).max(u64::from(start))
                                    < end.min(u64::from(s.addr) + u64::from(s.size))
                        })
                        .collect();
                    want.sort_by_key(|s| s.addr);
                    assert_eq!(t.overlapping(start, end), want);
                    if len == 1 {
                        assert_eq!(t.covering(start), want);
                    }
                }
            }
        }
        let t = table();
        assert!(t.overlapping(0x100, 0x100).is_empty());
        assert!(t.overlapping(0x101, 0x100).is_empty());
    }

    #[test]
    fn covering_uses_sizes_and_skips_zero_size() {
        let t = table();
        let names: Vec<_> = t.covering(0x105).iter().map(|s| s.addr).collect();
        assert_eq!(names, vec![0x080, 0x100]);
        assert_eq!(t.func_at(0x105).map(|s| s.addr), Some(0x100));
        assert_eq!(t.func_at(0x110), None);
        assert_eq!(t.covering(0x480).len(), 0);
        assert_eq!(t.at(0x110).count(), 1);
        assert_eq!(t.in_range(0x100, 0x201).count(), 3);
        assert_eq!(t.overlapping(0x480, 0x500).len(), 0);
        assert_eq!(t.overlapping(0x47f, 0x500).len(), 1);
    }
}
