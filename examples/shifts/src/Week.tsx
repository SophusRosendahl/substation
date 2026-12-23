import type { Pending } from "./App";
import type { Schedule, Shift } from "./api";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/**
 * The week as a grid: a row per person (and one for open shifts), a column
 * per day. A change the agent proposed is drawn dashed in the row of the
 * person it would go to, with Accept and Reject.
 */
export function Week({ schedule, pending, selected, onSelect, onAccept, onReject }: { schedule: Schedule; pending: Pending[]; selected?: string; onSelect: (id: string) => void; onAccept: (id: string) => void; onReject: (id: string) => void }) {
  const shiftOf = (id: string) => schedule.shifts.find((s) => s.id === id);
  const rows = [{ name: null as string | null, label: "Open", hours: "" }, ...schedule.people.map((p) => ({ name: p.name as string | null, label: p.name, hours: `${p.hours} / ${p.maxHours} h` }))];
  return (
    <table>
      <thead>
        <tr>
          <th />
          {DAYS.map((d) => (
            <th key={d}>{d}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <th>
              {row.label}
              <small>{row.hours}</small>
            </th>
            {DAYS.map((day) => (
              <td key={day} className={schedule.people.find((p) => p.name === row.name)?.off.includes(day) ? "off" : undefined}>
                {schedule.shifts.filter((s) => s.day === day && s.person === row.name).map((s) => (
                  <button key={s.id} className={`shift ${s.role}`} aria-pressed={s.id === selected} data-moving={pending.some((p) => p.shiftId === s.id) || undefined} onClick={() => onSelect(s.id)}>
                    {label(s)}
                  </button>
                ))}
                {pending.filter((p) => p.person === row.name && shiftOf(p.shiftId)?.day === day).map((p) => (
                  <div key={p.id} className="shift proposed" role="group" aria-label={`Proposed: ${label(shiftOf(p.shiftId)!)} to ${row.label}`}>
                    {label(shiftOf(p.shiftId)!)}
                    <small>from {shiftOf(p.shiftId)!.person ?? "open"}</small>
                    <button onClick={() => onAccept(p.id)}>Accept</button>
                    <button onClick={() => onReject(p.id)}>Reject</button>
                  </div>
                ))}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const label = (s: Shift) => `${s.slot} · ${s.role}`;
