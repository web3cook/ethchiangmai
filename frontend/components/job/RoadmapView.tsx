import type { Roadmap } from "@/lib/api/types";
import { dateTime, money } from "@/lib/format";
import { EVIDENCE_LABEL, sumCosts } from "@/lib/rules";

export function RoadmapView({ roadmap, showTasks = true }: { roadmap: Roadmap; showTasks?: boolean }) {
  return (
    <div>
      <dl className="facts">
        <dt>Goal</dt>
        <dd className="prewrap">{roadmap.goal}</dd>
        <dt>Met when</dt>
        <dd className="prewrap">{roadmap.goalCheck}</dd>
        <dt>Deadline</dt>
        <dd>{dateTime(roadmap.deadline)}</dd>
        {roadmap.status !== "funded" && (
          <>
            <dt>Pay before</dt>
            <dd>{dateTime(roadmap.fundBy)}</dd>
          </>
        )}
      </dl>
      {showTasks && (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Proof</th>
                <th>Due</th>
                <th className="right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {roadmap.tasks.map((t, i) => (
                <tr key={i}>
                  <td>
                    <div className="task-title">{t.title}</div>
                    <div className="small">Accepted when: {t.acceptanceCriterion}</div>
                  </td>
                  <td>{EVIDENCE_LABEL[t.evidenceType]}</td>
                  <td>{dateTime(t.dueDate)}</td>
                  <td className="right nowrap">{money(t.cost)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>Total of all tasks</td>
                <td className="right nowrap">{money(sumCosts(roadmap.tasks))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
