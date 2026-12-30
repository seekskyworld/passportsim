# /// script
# dependencies = ["z3-solver==4.16.0.0"]
# ///
"""Run with uv run scripts/prove_properties.py. Models, not verification of compiled Rust."""
from z3 import And, BitVecs, Bool, If, Implies, Ints, Not, Solver, sat, unsat


def prove(name, assumptions, claim):
    solver = Solver()
    solver.set(timeout=10000)
    solver.add(*assumptions)
    if solver.check() != sat:
        raise RuntimeError(f"{name}: inconsistent or unknown premises")
    solver.add(Not(claim))
    result = solver.check()
    if result != unsat:
        raise RuntimeError(f"{name}: {solver.model() if result == sat else result}")
    print("proved", name)


# pemu-core/regstore.rs: every mask and word is a 32-bit bit-vector.
old, value, window, rw, clear, set_bits = BitVecs("old value window rw clear set_bits", 32)
w = value & window
stored = rw & window
new = (((old & ~stored) | (w & stored)) & ~(w & clear)) | (w & set_bits)
disjoint = [rw & clear == 0, rw & set_bits == 0, set_bits & clear == 0]
prove("no write outside the byte window", [], (old ^ new) & ~window == 0)
prove("read-only bits never change on write", [], (old ^ new) & ~(rw | clear | set_bits) == 0)
prove("RW replaces exactly addressed bits", disjoint, new & stored == w & rw)
prove("W1C never sets", disjoint, new & clear == old & clear & ~w)
prove("W1S never clears", disjoint, new & set_bits == (old | w) & set_bits)

# Battery::advance, in ps and mA.us. i32 * floor(u64/10^6) plus
# a nonnegative i64 capacity fits the signed i128 intermediate.
last, now, current, charge, capacity = Ints("last now current charge capacity")
bounds = [0 <= last, last <= now, now < 2**64, -(2**31) <= current, current < 2**31,
          0 <= charge, charge <= capacity, capacity < 2**63]
dt = (now - last) / 10**6
updated = last + dt * 10**6
raw = charge + current * dt
after = If(raw < 0, 0, If(raw > capacity, capacity, raw))
prove("clock cannot advance past now or lose whole microseconds", bounds,
      And(last <= updated, updated <= now, now - updated < 10**6))
prove("integrator fits i128", bounds, And(raw >= -(2**127), raw < 2**127))
prove("charge stays in range", bounds, And(0 <= after, after <= capacity))
prove("charge follows current sign", bounds,
      And(Implies(current <= 0, after <= charge), Implies(current >= 0, after >= charge)))

# The LVGL visibility predicate only needs the sign of the far edge.
x, width = Ints("x width")
lo, hi = -(2**31), 2**31 - 1
edge = x + width
saturated = If(edge < lo, lo, If(edge > hi, hi, edge))
prove("saturation preserves the off-screen edge test", [lo <= x, x <= hi, lo <= width, width <= hi],
      (saturated <= 0) == (edge <= 0))

# MicCapture::journal packs frames into interleaved RX slots.
frames, frame, slot, slots = Ints("frames frame slot slots")
idx = frame * slots + slot
prove("RX interleave never writes past a chunk",
      [1 <= frames, frames <= 240, 0 <= frame, frame < frames,
       1 <= slots, slots <= 2, 0 <= slot, slot < slots],
      And(idx >= 0, idx < frames * slots))

# uiTree.render pre-order induction step, with the root at zero.
parent, kept, invisible = Ints("depth kept invisible")
visible = Bool("parent_kept")
prove("collapsed ancestors contribute no indentation",
      [parent >= 0, 0 <= kept, 0 <= invisible, parent == kept + invisible],
      kept + If(visible, 1, 0) == parent + 1 - (invisible + If(visible, 0, 1)))

# SymbolTable::overlapping. Every preceding interval ends at or below
# reach. The forward step preserves that upper bound even across aliases.
prior, reach, sym_end, start, end, addr = Ints("prior reach sym_end start end addr")
next_reach = If(sym_end > reach, sym_end, reach)
prove("prefix maximum bounds all earlier ends", [prior <= reach],
      And(prior <= next_reach, sym_end <= next_reach))
prove("stopping at a completed prefix misses no overlap",
      [addr < sym_end, sym_end <= reach, reach <= start, start < end],
      Not(And(addr < end, start < sym_end)))
prove("a nonempty half-open intersection needs both strict inequalities",
      [addr < sym_end, start < end],
      (If(addr > start, addr, start) < If(sym_end < end, sym_end, end))
      == And(addr < end, start < sym_end))

# Ble deadlines. An overdue event is scheduled now, preserving its radio time.
due, interval = Ints("due interval")
following = due + interval
scheduled = If(following > now, following, now)
prove("the next radio instant advances and the scheduler never goes backwards",
      [0 <= due, due <= now, interval > 0, following * 10**6 < 2**64],
      And(following > due, scheduled >= now, scheduled >= following))
