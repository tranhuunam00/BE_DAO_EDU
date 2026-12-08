import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SessionStatus } from '../../../../domain/value-objects/session-status.enum';
import {
  AssignmentByClassRow,
  AssignmentSummary,
  AttendanceByClassRow,
  AttendanceByMonth,
  AttendanceSummary,
  ReportFilters,
  ReportsQueryPort,
  RevenueByMonth,
  RevenueByCenterRow,
  RevenueSummary,
  SalaryByMonth,
  SalaryByTeacherRow,
  SalarySummary,
  TopAbsentStudent,
  TopAttendanceStudentRow,
  StudentsSummary,
  NewStudentsByMonthRow,
  NewStudentRow,
} from '../../application/ports/reports-query.port';

@Injectable()
export class TypeOrmReportsQueryAdapter extends ReportsQueryPort {
  constructor(private readonly ds: DataSource) {
    super();
  }

  // ── Revenue ──────────────────────────────────────────

  async getRevenueSummary(filters: ReportFilters): Promise<RevenueSummary> {
    const { where, params } = this.billWhereClause(filters);
    const subWhere = where.replace(/b\./g, 'sub_b.');
    const rows = await this.ds.query(
      `SELECT
         COALESCE(SUM(b.total_amount), 0)::numeric AS expected,
         COALESCE(SUM(b.paid_amount), 0)::numeric  AS paid
       FROM student_monthly_bills b
       WHERE b.id IN (
         SELECT sub_b.id
         FROM student_monthly_bills sub_b
         JOIN students s ON s.id = sub_b.student_id
         LEFT JOIN class_students cs ON cs.student_id = s.id
         LEFT JOIN classes cl ON cl.id = cs.class_id
         ${subWhere}
       )`,
      params,
    );
    const expected = Number(rows[0]?.expected ?? 0);
    const paid = Number(rows[0]?.paid ?? 0);
    return {
      totalExpected: expected,
      totalPaid: paid,
      totalDebt: Math.max(expected - paid, 0),
      collectionRate: expected > 0 ? Number(((paid / expected) * 100).toFixed(1)) : 0,
    };
  }

  async getRevenueByMonth(filters: ReportFilters): Promise<RevenueByMonth[]> {
    const { where, params } = this.billWhereClause(filters, true);
    const subWhere = where.replace(/b\./g, 'sub_b.');
    const rows = await this.ds.query(
      `SELECT
         b.month,
         COALESCE(SUM(b.total_amount), 0)::numeric AS expected,
         COALESCE(SUM(b.paid_amount), 0)::numeric  AS paid
       FROM student_monthly_bills b
       WHERE b.id IN (
         SELECT sub_b.id
         FROM student_monthly_bills sub_b
         JOIN students s ON s.id = sub_b.student_id
         LEFT JOIN class_students cs ON cs.student_id = s.id
         LEFT JOIN classes cl ON cl.id = cs.class_id
         ${subWhere}
       )
       GROUP BY b.month
       ORDER BY b.month DESC
       LIMIT 12`,
      params,
    );
    return rows.map((r: any) => ({
      month: r.month,
      expected: Number(r.expected),
      paid: Number(r.paid),
    }));
  }

  async getRevenueByCenter(filters: ReportFilters): Promise<RevenueByCenterRow[]> {
    const { where, params } = this.billWhereClause(filters);
    const cleanWhere = where.replace(/cs\./g, 'bi.');
    const rows = await this.ds.query(
      `SELECT
         ct.id AS "centerId",
         ct.name AS "centerName",
         COALESCE(SUM(bi.total_amount), 0)::numeric AS expected,
         COALESCE(SUM(bi.total_amount * (CASE WHEN b.total_amount > 0 THEN b.paid_amount / b.total_amount ELSE 0 END)), 0)::numeric AS paid
       FROM student_monthly_bill_items bi
       JOIN student_monthly_bills b ON b.id = bi.bill_id
       JOIN students s ON s.id = b.student_id
       LEFT JOIN classes cl ON cl.id = bi.class_id
       LEFT JOIN centers ct ON ct.id = cl.center_id
       ${cleanWhere}
       GROUP BY ct.id, ct.name
       ORDER BY expected DESC`,
      params,
    );
    return rows.map((r: any) => ({
      centerId: r.centerId || '',
      centerName: r.centerName || 'Chưa xác định',
      expected: Number(r.expected),
      paid: Number(r.paid),
    }));
  }

  // ── Salary ───────────────────────────────────────────

  async getSalarySummary(filters: ReportFilters): Promise<SalarySummary> {
    const { where, params } = this.salaryWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         COALESCE(wi.role, CASE WHEN t.type = 'Teaching Assistant' THEN 'assistant' ELSE 'teacher' END) AS "effectiveRole",
         COALESCE(SUM(wi.total_amount), 0)::numeric AS total,
         COALESCE(SUM(wi.total_amount * (CASE WHEN w.status = 'Paid' THEN 1 ELSE 0 END)), 0)::numeric AS paid
       FROM teacher_monthly_wages w
       JOIN teachers t ON t.id = w.teacher_id
       LEFT JOIN teacher_monthly_wage_items wi ON wi.wage_id = w.id
       LEFT JOIN classes cl ON cl.id = wi.class_id
       ${where}
       GROUP BY "effectiveRole"`,
      params,
    );

    let totalMainTeacher = 0;
    let totalTA = 0;
    let totalPaid = 0;

    for (const r of rows) {
      const total = Number(r.total);
      const paid = Number(r.paid);
      totalPaid += paid;
      if (r.effectiveRole === 'assistant') {
        totalTA += total;
      } else {
        totalMainTeacher += total;
      }
    }

    return {
      totalMainTeacher,
      totalTA,
      totalExpense: totalMainTeacher + totalTA,
      totalPaid,
      totalUnpaid: totalMainTeacher + totalTA - totalPaid,
    };
  }

  async getSalaryByTeacher(filters: ReportFilters): Promise<SalaryByTeacherRow[]> {
    const { where, params } = this.salaryWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         t.id AS "teacherId",
         t.teacher_id AS "teacherCode",
         CONCAT(t.last_name, ' ', t.first_name) AS "teacherName",
         t.type,
         COALESCE(SUM(wi.sessions_count), 0)::int AS sessions,
         COALESCE(SUM(wi.total_amount), 0)::numeric AS "totalAmount",
         COALESCE(SUM(wi.total_amount * (CASE WHEN w.status = 'Paid' THEN 1 ELSE 0 END)), 0)::numeric AS "paidAmount",
         MAX(w.status) AS status
       FROM teacher_monthly_wages w
       JOIN teachers t ON t.id = w.teacher_id
       LEFT JOIN teacher_monthly_wage_items wi ON wi.wage_id = w.id
       LEFT JOIN classes cl ON cl.id = wi.class_id
       ${where}
       GROUP BY t.id, t.teacher_id, t.last_name, t.first_name, t.type
       ORDER BY "totalAmount" DESC`,
      params,
    );

    return rows.map((r: any) => ({
      teacherId: r.teacherId,
      teacherCode: r.teacherCode,
      teacherName: r.teacherName,
      type: r.type,
      sessions: Number(r.sessions),
      totalAmount: Number(r.totalAmount),
      paidAmount: Number(r.paidAmount),
      status: r.status,
    }));
  }

  async getSalaryByMonth(filters: ReportFilters): Promise<SalaryByMonth[]> {
    const { where, params } = this.salaryWhereClause(filters, true);
    const rows = await this.ds.query(
      `SELECT
         w.month,
         COALESCE(wi.role, CASE WHEN t.type = 'Teaching Assistant' THEN 'assistant' ELSE 'teacher' END) AS "effectiveRole",
         COALESCE(SUM(wi.total_amount), 0)::numeric AS total
       FROM teacher_monthly_wages w
       JOIN teachers t ON t.id = w.teacher_id
       LEFT JOIN teacher_monthly_wage_items wi ON wi.wage_id = w.id
       LEFT JOIN classes cl ON cl.id = wi.class_id
       ${where}
       GROUP BY w.month, "effectiveRole"
       ORDER BY w.month DESC
       LIMIT 24`,
      params,
    );

    const monthMap: Record<string, { mainTeacher: number; ta: number }> = {};
    for (const r of rows) {
      if (!monthMap[r.month]) monthMap[r.month] = { mainTeacher: 0, ta: 0 };
      if (r.effectiveRole === 'assistant') {
        monthMap[r.month].ta += Number(r.total);
      } else {
        monthMap[r.month].mainTeacher += Number(r.total);
      }
    }

    return Object.entries(monthMap)
      .map(([month, data]) => ({ month, ...data }))
      .sort((a, b) => b.month.localeCompare(a.month))
      .slice(0, 12);
  }

  // ── Attendance ───────────────────────────────────────

  async getAttendanceSummary(filters: ReportFilters): Promise<AttendanceSummary> {
    const { where, params } = this.attendanceWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE sa.is_present = true)::int AS present,
         COUNT(*) FILTER (WHERE sa.is_present = false)::int AS absent
       FROM student_attendance sa
       JOIN class_sessions cs ON cs.id = sa.class_session_id
       JOIN classes cl ON cl.id = cs.class_id
       ${where}`,
      params,
    );
    const total = Number(rows[0]?.total ?? 0);
    const present = Number(rows[0]?.present ?? 0);
    const absent = Number(rows[0]?.absent ?? 0);
    return {
      totalSessions: total,
      totalPresent: present,
      totalAbsent: absent,
      attendanceRate: total > 0 ? Number(((present / total) * 100).toFixed(1)) : 0,
    };
  }

  async getAttendanceByClass(filters: ReportFilters): Promise<AttendanceByClassRow[]> {
    const { where, params } = this.attendanceWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         cl.id AS "classId",
         cl.class_code AS "classCode",
         cl.class_name AS "className",
         COUNT(*)::int AS "totalSessions",
         COUNT(*) FILTER (WHERE sa.is_present = true)::int AS "presentCount",
         COUNT(*) FILTER (WHERE sa.is_present = false)::int AS "absentCount"
       FROM student_attendance sa
       JOIN class_sessions cs ON cs.id = sa.class_session_id
       JOIN classes cl ON cl.id = cs.class_id
       ${where}
       GROUP BY cl.id, cl.class_code, cl.class_name
       ORDER BY "totalSessions" DESC`,
      params,
    );

    if (rows.length === 0) return [];

    // Fetch individual sessions for these classes
    const sessions = await this.ds.query(
      `SELECT
         cs.id AS "sessionId",
         cs.class_id AS "classId",
         TO_CHAR(cs.date::date, 'YYYY-MM-DD') AS "date"
       FROM class_sessions cs
       LEFT JOIN classes cl ON cl.id = cs.class_id
       ${where}
       ORDER BY cs.date ASC`,
      params,
    );

    // Fetch detailed student attendance
    const attendanceRecords = await this.ds.query(
      `SELECT
         sa.student_id AS "studentId",
         s.student_id AS "studentCode",
         CONCAT(s.last_name, ' ', s.first_name) AS "studentName",
         s.mobile AS "mobile",
         sa.class_session_id AS "sessionId",
         sa.is_present AS "isPresent",
         sa.evaluation_score AS "evaluationScore",
         sa.evaluation_comment AS "evaluationComment",
         cs.class_id AS "classId",
         TO_CHAR(cs.date::date, 'YYYY-MM') AS "month",
         b_direct.status AS "directBillStatus",
         sa.billed_amount AS "billedAmount"
       FROM student_attendance sa
       JOIN class_sessions cs ON cs.id = sa.class_session_id
       JOIN students s ON s.id = sa.student_id
       LEFT JOIN classes cl ON cl.id = cs.class_id
       LEFT JOIN student_monthly_bills b_direct ON b_direct.id = sa.bill_id
       ${where}
       ORDER BY s.last_name ASC`,
      params,
    );

    // Fetch billing items
    const billConditions: string[] = ['1=1'];
    const billParams: any[] = [];
    const bIdx = { value: 1 };
    if (filters.startMonth) {
      billConditions.push(`b.month >= $${bIdx.value++}`);
      billParams.push(filters.startMonth);
    }
    if (filters.endMonth) {
      billConditions.push(`b.month <= $${bIdx.value++}`);
      billParams.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth) {
      billConditions.push(`b.month = $${bIdx.value++}`);
      billParams.push(filters.month);
    }
    this.applyClassFilters(filters, billConditions, billParams, bIdx, 'bi.class_id');

    const billingItems = await this.ds.query(
      `SELECT
         bi.class_id AS "classId",
         b.student_id AS "studentId",
         b.month AS "month",
         bi.rate AS "rate",
         bi.total_amount AS "totalAmount",
         b.status AS "paymentStatus"
       FROM student_monthly_bill_items bi
       JOIN student_monthly_bills b ON b.id = bi.bill_id
       LEFT JOIN classes cl ON cl.id = bi.class_id
       WHERE ${billConditions.join(' AND ')}`,
      billParams,
    );

    // Fetch pricing rules for each class
    const defaultPricing = await this.ds.query(
      `SELECT
         cl.id AS "classId",
         p.effective_from AS "effectiveFrom",
         p.effective_to AS "effectiveTo",
         COALESCE(p.price_per_session, 0)::numeric AS "rate"
       FROM classes cl
       JOIN course_level_pricing p ON p.course_level_id = cl.course_level_id
       WHERE p.type = 'student' AND p.price_per_session > 0
       ORDER BY p.effective_from DESC`
    );
    const pricingRulesByClass = new Map<string, Array<{ effectiveFrom: string; effectiveTo: string | null; rate: number }>>();
    for (const p of defaultPricing) {
      if (!pricingRulesByClass.has(p.classId)) {
        pricingRulesByClass.set(p.classId, []);
      }
      pricingRulesByClass.get(p.classId)!.push({
        effectiveFrom: p.effectiveFrom,
        effectiveTo: p.effectiveTo,
        rate: Number(p.rate),
      });
    }

    const getEffectiveRate = (classId: string, date?: string): number => {
      const rules = pricingRulesByClass.get(classId) || [];
      if (!date) return rules[0]?.rate || 0;
      const targetDate = String(date).slice(0, 10);
      const matched = rules.find((r) => {
        const from = String(r.effectiveFrom).slice(0, 10);
        const to = r.effectiveTo ? String(r.effectiveTo).slice(0, 10) : null;
        return from <= targetDate && (!to || to >= targetDate);
      });
      if (matched) return matched.rate;
      return rules[0]?.rate || 0;
    };

    // Map sessions to class & map session dates
    const sessionsByClass = new Map<string, any[]>();
    const sessionDateMap = new Map<string, string>();
    for (const sess of sessions) {
      if (!sessionsByClass.has(sess.classId)) {
        sessionsByClass.set(sess.classId, []);
      }
      sessionsByClass.get(sess.classId)!.push({
        sessionId: sess.sessionId,
        date: sess.date,
      });
      sessionDateMap.set(sess.sessionId, sess.date);
    }

    // Map student monthly rates & payment status: key = `${studentId}_${classId}_${month}`
    const rateMap = new Map<string, number>();
    const billStatusMap = new Map<string, string>();
    for (const item of billingItems) {
      const key = `${item.studentId}_${item.classId}_${item.month}`;
      rateMap.set(key, Number(item.rate));
      billStatusMap.set(key, item.paymentStatus);
    }

    // Initialize and map students and attendance
    const studentsByClass = new Map<string, Map<string, any>>();
    for (const record of attendanceRecords) {
      if (!studentsByClass.has(record.classId)) {
        studentsByClass.set(record.classId, new Map());
      }
      const classMap = studentsByClass.get(record.classId)!;
      if (!classMap.has(record.studentId)) {
        classMap.set(record.studentId, {
          studentId: record.studentId,
          studentCode: record.studentCode,
          studentName: record.studentName,
          mobile: record.mobile || '—',
          attendance: {},
          presentCount: 0,
          absentCount: 0,
          pricePerSession: 0,
          totalTuition: 0,
          paymentStatus: '—',
        });
      }

      const student = classMap.get(record.studentId)!;
      const rateKey = `${record.studentId}_${record.classId}_${record.month}`;
      const sessionDate = sessionDateMap.get(record.sessionId);
      const sessionRate = record.billedAmount !== null && record.billedAmount !== undefined
        ? Number(record.billedAmount)
        : (rateMap.get(rateKey) ?? getEffectiveRate(record.classId, sessionDate));
      const sessionBillStatus = record.directBillStatus || billStatusMap.get(rateKey) || 'Unpaid';

      student.attendance[record.sessionId] = {
        isPresent: record.isPresent,
        rate: sessionRate,
        evaluationScore: record.evaluationScore !== null && record.evaluationScore !== undefined ? String(record.evaluationScore) : null,
        evaluationComment: record.evaluationComment,
        paymentStatus: sessionBillStatus,
      };

      if (record.isPresent) {
        student.presentCount++;
        student.totalTuition += sessionRate;
      } else {
        student.absentCount++;
      }
    }

    for (const item of billingItems) {
      const classMap = studentsByClass.get(item.classId);
      if (classMap) {
        const student = classMap.get(item.studentId);
        if (student) {
          student.pricePerSession = Number(item.rate);
          // Keep the worst payment status across months
          if (item.paymentStatus === 'Unpaid') {
            student.paymentStatus = 'Unpaid';
          } else if (item.paymentStatus === 'Partially_Paid' && student.paymentStatus !== 'Unpaid') {
            student.paymentStatus = 'Partially_Paid';
          } else if (student.paymentStatus === '—') {
            student.paymentStatus = item.paymentStatus;
          }
        }
      }
    }

    for (const [classId, classMap] of studentsByClass.entries()) {
      const defaultRate = getEffectiveRate(classId);
      for (const student of classMap.values()) {
        if (student.pricePerSession === 0) {
          student.pricePerSession = defaultRate;
        }
      }
    }

    return rows.map((r: any) => {
      const total = Number(r.totalSessions);
      const present = Number(r.presentCount);
      const classMap = studentsByClass.get(r.classId);
      const studentsList = classMap ? Array.from(classMap.values()) : [];
      return {
        classId: r.classId,
        classCode: r.classCode,
        className: r.className,
        totalSessions: total,
        presentCount: present,
        absentCount: Number(r.absentCount),
        rate: total > 0 ? Number(((present / total) * 100).toFixed(1)) : 0,
        sessions: sessionsByClass.get(r.classId) || [],
        students: studentsList,
      };
    });
  }

  async getAttendanceByMonth(filters: ReportFilters): Promise<AttendanceByMonth[]> {
    const { where, params } = this.attendanceWhereClause(filters, true);
    const rows = await this.ds.query(
      `SELECT
         TO_CHAR(cs.date::date, 'YYYY-MM') AS month,
         COUNT(*) FILTER (WHERE sa.is_present = true)::int AS present,
         COUNT(*) FILTER (WHERE sa.is_present = false)::int AS absent
       FROM student_attendance sa
       JOIN class_sessions cs ON cs.id = sa.class_session_id
       JOIN classes cl ON cl.id = cs.class_id
       ${where}
       GROUP BY month
       ORDER BY month DESC
       LIMIT 12`,
      params,
    );
    return rows.map((r: any) => {
      const present = Number(r.present);
      const absent = Number(r.absent);
      const total = present + absent;
      return {
        month: r.month,
        rate: total > 0 ? Number(((present / total) * 100).toFixed(1)) : 0,
        present,
        absent,
      };
    });
  }

  async getTopAbsentStudents(filters: ReportFilters): Promise<TopAbsentStudent[]> {
    const { where, params } = this.attendanceWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         s.id AS "studentId",
         s.student_id AS "studentCode",
         CONCAT(s.last_name, ' ', s.first_name) AS "studentName",
         COUNT(*) FILTER (WHERE sa.is_present = false)::int AS "absentCount",
         COUNT(*)::int AS "totalSessions"
       FROM student_attendance sa
       JOIN class_sessions cs ON cs.id = sa.class_session_id
       JOIN classes cl ON cl.id = cs.class_id
       JOIN students s ON s.id = sa.student_id
       ${where}
       GROUP BY s.id, s.student_id, s.last_name, s.first_name
       HAVING COUNT(*) FILTER (WHERE sa.is_present = false) > 0
       ORDER BY "absentCount" DESC
       LIMIT 15`,
      params,
    );
    return rows.map((r: any) => {
      const absent = Number(r.absentCount);
      const total = Number(r.totalSessions);
      return {
        studentId: r.studentId,
        studentCode: r.studentCode,
        studentName: r.studentName,
        absentCount: absent,
        totalSessions: total,
        rate: total > 0 ? Number(((absent / total) * 100).toFixed(1)) : 0,
      };
    });
  }

  // ── Top Students Attendance (DENSE_RANK, xu ly tie) ──

  private buildTopAttendanceSql(rankBy: 'present' | 'absent', where: string): string {
    const orderCol = rankBy === 'present' ? '"presentCount"' : '"absentCount"';
    // Chi tinh HS co buoi thuc su (tranh rank ao khi absentCount = 0 cho "top it nhat")
    const having   = rankBy === 'absent'
      ? 'HAVING COUNT(*) FILTER (WHERE sa.is_present = false) > 0'
      : 'HAVING COUNT(*) > 0';
    return `
      SELECT
        "studentId", "studentCode", "fullName",
        "presentCount", "absentCount", "totalSessions",
        CASE WHEN "totalSessions" > 0
          THEN ROUND(("presentCount"::numeric / "totalSessions") * 100, 1)
          ELSE 0 END AS "attendanceRate",
        DENSE_RANK() OVER (ORDER BY ${orderCol} DESC) AS rank
      FROM (
        SELECT
          s.id             AS "studentId",
          s.student_id     AS "studentCode",
          CONCAT(s.last_name, ' ', s.first_name) AS "fullName",
          COUNT(*) FILTER (WHERE sa.is_present = true)::int  AS "presentCount",
          COUNT(*) FILTER (WHERE sa.is_present = false)::int AS "absentCount",
          COUNT(*)::int AS "totalSessions"
        FROM student_attendance sa
        JOIN class_sessions cs ON cs.id = sa.class_session_id
        JOIN classes cl        ON cl.id = cs.class_id
        JOIN students s        ON s.id  = sa.student_id
        ${where}
        GROUP BY s.id, s.student_id, s.last_name, s.first_name
        ${having}
      ) agg
    `;
  }

  async getTopPresentStudents(filters: ReportFilters): Promise<TopAttendanceStudentRow[]> {
    const { where, params } = this.attendanceWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT * FROM (${this.buildTopAttendanceSql('present', where)}) ranked
       WHERE rank <= 5
       ORDER BY rank, "studentCode" ASC`,
      params,
    );
    return rows.map((r: any) => ({
      studentId:      r.studentId,
      studentCode:    r.studentCode,
      fullName:       r.fullName,
      presentCount:   Number(r.presentCount),
      absentCount:    Number(r.absentCount),
      totalSessions:  Number(r.totalSessions),
      attendanceRate: Number(r.attendanceRate),
      rank:           Number(r.rank),
    }));
  }

  async getTopAbsentStudentsRanked(filters: ReportFilters): Promise<TopAttendanceStudentRow[]> {
    const { where, params } = this.attendanceWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT * FROM (${this.buildTopAttendanceSql('absent', where)}) ranked
       WHERE rank <= 5
       ORDER BY rank, "studentCode" ASC`,
      params,
    );
    return rows.map((r: any) => ({
      studentId:      r.studentId,
      studentCode:    r.studentCode,
      fullName:       r.fullName,
      presentCount:   Number(r.presentCount),
      absentCount:    Number(r.absentCount),
      totalSessions:  Number(r.totalSessions),
      attendanceRate: Number(r.attendanceRate),
      rank:           Number(r.rank),
    }));
  }

  // ── Assignments ──────────────────────────────────────

  async getAssignmentSummary(filters: ReportFilters): Promise<AssignmentSummary> {
    const { where, params } = this.assignmentWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         COUNT(DISTINCT a.id)::int AS assigned,
         COUNT(sub.id)::int AS submitted,
         COUNT(sub.id) FILTER (WHERE sub.status = 'graded')::int AS graded,
         COALESCE(AVG(sub.score) FILTER (WHERE sub.status = 'graded'), 0)::numeric AS avg_score
       FROM assignments a
       JOIN classes cl ON cl.id = a.class_id
       LEFT JOIN assignment_submissions sub ON sub.assignment_id = a.id
       ${where}`,
      params,
    );

    const assigned = Number(rows[0]?.assigned ?? 0);
    const submitted = Number(rows[0]?.submitted ?? 0);
    const graded = Number(rows[0]?.graded ?? 0);

    // Count total expected submissions (assigned assignments × enrolled students)
    const expectedRows = await this.ds.query(
      `SELECT
         COALESCE(SUM(enrolled.cnt), 0)::int AS total_expected
       FROM assignments a
       JOIN classes cl ON cl.id = a.class_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS cnt FROM class_students cs WHERE cs.class_id = a.class_id AND cs.status = 'Active'
       ) enrolled ON true
       ${where}`,
      params,
    );
    const totalExpected = Number(expectedRows[0]?.total_expected ?? 0);
    const missing = Math.max(totalExpected - submitted, 0);

    return {
      totalAssigned: assigned,
      totalSubmitted: submitted,
      totalGraded: graded,
      totalMissing: missing,
      averageScore: Number(Number(rows[0]?.avg_score ?? 0).toFixed(1)),
    };
  }

  async getAssignmentByClass(filters: ReportFilters): Promise<AssignmentByClassRow[]> {
    const { where, params } = this.assignmentWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         cl.id AS "classId",
         cl.class_code AS "classCode",
         cl.class_name AS "className",
         COUNT(DISTINCT a.id)::int AS assigned,
         COUNT(sub.id)::int AS submitted,
         COUNT(sub.id) FILTER (WHERE sub.status = 'graded')::int AS graded,
         COALESCE(AVG(sub.score) FILTER (WHERE sub.status = 'graded'), 0)::numeric AS avg_score
       FROM assignments a
       JOIN classes cl ON cl.id = a.class_id
       LEFT JOIN assignment_submissions sub ON sub.assignment_id = a.id
       ${where}
       GROUP BY cl.id, cl.class_code, cl.class_name
       ORDER BY assigned DESC`,
      params,
    );

    return rows.map((r: any) => {
      const assigned = Number(r.assigned);
      const submitted = Number(r.submitted);
      return {
        classId: r.classId,
        classCode: r.classCode,
        className: r.className,
        assigned,
        submitted,
        graded: Number(r.graded),
        missing: Math.max(0, assigned - submitted),
        averageScore: Number(Number(r.avg_score).toFixed(1)),
      };
    });
  }

  // ── Students ───────────────────────────────────────

  async getStudentsSummary(filters: ReportFilters): Promise<StudentsSummary> {
    const { where, params } = this.studentWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         COUNT(DISTINCT s.id)::int AS total,
         COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'Active')::int AS active
       FROM students s
       LEFT JOIN class_students cs ON cs.student_id = s.id
       LEFT JOIN classes cl ON cl.id = cs.class_id
       ${where}`,
      params,
    );

    let monthVal = filters.month;
    if (!monthVal) {
      const maxStudentRes = await this.ds.query(
        `SELECT MAX(created_at) AS max FROM students`
      );
      monthVal = maxStudentRes[0]?.max 
        ? new Date(maxStudentRes[0].max).toISOString().slice(0, 7)
        : new Date().toISOString().slice(0, 7);
    }

    const newStudentsRows = await this.ds.query(
      `SELECT COUNT(DISTINCT s.id)::int AS count
       FROM students s
       LEFT JOIN class_students cs ON cs.student_id = s.id
       LEFT JOIN classes cl ON cl.id = cs.class_id
       ${where} AND TO_CHAR(s.created_at, 'YYYY-MM') = $${params.length + 1}`,
      [...params, monthVal],
    );

    return {
      totalStudents: Number(rows[0]?.total ?? 0),
      activeStudents: Number(rows[0]?.active ?? 0),
      newStudentsThisMonth: Number(newStudentsRows[0]?.count ?? 0),
    };
  }

  async getNewStudentsByMonth(filters: ReportFilters): Promise<NewStudentsByMonthRow[]> {
    const { where, params } = this.studentWhereClause(filters, true);
    const rows = await this.ds.query(
      `SELECT
         TO_CHAR(s.created_at, 'YYYY-MM') AS month,
         COUNT(DISTINCT s.id)::int AS count
       FROM students s
       LEFT JOIN class_students cs ON cs.student_id = s.id
       LEFT JOIN classes cl ON cl.id = cs.class_id
       ${where}
       GROUP BY month
       ORDER BY month DESC
       LIMIT 12`,
      params,
    );
    return rows.map((r: any) => ({
      month: r.month,
      count: Number(r.count),
    }));
  }

  async getNewStudentsList(filters: ReportFilters): Promise<NewStudentRow[]> {
    const { where, params } = this.studentWhereClause(filters);
    const rows = await this.ds.query(
      `SELECT
         s.id AS "studentId",
         s.student_id AS "studentCode",
         CONCAT(s.last_name, ' ', s.first_name) AS "studentName",
         s.birthdate AS "birthdate",
         s.mobile,
         s.status,
         s.created_at AS "createdAt",
         STRING_AGG(DISTINCT cl.class_name, ', ') AS "classNames"
       FROM students s
       LEFT JOIN class_students cs ON cs.student_id = s.id
       LEFT JOIN classes cl ON cl.id = cs.class_id
       ${where}
       GROUP BY s.id, s.student_id, s.last_name, s.first_name, s.birthdate, s.mobile, s.status, s.created_at
       ORDER BY s.first_name ASC, s.last_name ASC
       LIMIT 50`,
      params,
    );
    return rows.map((r: any) => ({
      studentId: r.studentId,
      studentCode: r.studentCode,
      studentName: r.studentName,
      birthdate: r.birthdate,
      mobile: r.mobile,
      status: r.status,
      createdAt: r.createdAt,
      classNames: r.classNames || '—',
    }));
  }

  // ── Filter helpers ───────────────────────────────────

  private applyClassFilters(
    filters: ReportFilters,
    conditions: string[],
    params: any[],
    idx: { value: number },
    columnPrefix = 'cs.class_id'
  ) {
    if (filters.classIds && filters.classIds.length > 0) {
      const placeHolders = filters.classIds.map(() => `$${idx.value++}`).join(', ');
      conditions.push(`${columnPrefix} IN (${placeHolders})`);
      params.push(...filters.classIds);
    } else if (filters.classId) {
      conditions.push(`${columnPrefix} = $${idx.value++}`);
      params.push(filters.classId);
    }
    if (filters.classStatus) {
      conditions.push(`cl.status = $${idx.value++}`);
      params.push(filters.classStatus);
    }
  }

  private studentWhereClause(filters: ReportFilters, skipMonth = false) {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`TO_CHAR(s.created_at, 'YYYY-MM') >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`TO_CHAR(s.created_at, 'YYYY-MM') <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth && !skipMonth) {
      conditions.push(`TO_CHAR(s.created_at, 'YYYY-MM') = $${idx.value++}`);
      params.push(filters.month);
    }

    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cs.class_id');

    return { where: `WHERE ${conditions.join(' AND ')}`, params };
  }

  private billWhereClause(filters: ReportFilters, skipMonth = false) {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`b.month >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`b.month <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth && !skipMonth) {
      conditions.push(`b.month = $${idx.value++}`);
      params.push(filters.month);
    }

    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cs.class_id');

    return { where: `WHERE ${conditions.join(' AND ')}`, params };
  }

  private attendanceWhereClause(filters: ReportFilters, skipMonth = false) {
    const conditions: string[] = [
      `(cs.status = '${SessionStatus.COMPLETED}' OR cs.attendance_locked = true OR (cs.status = '${SessionStatus.SCHEDULED}' AND cs.date <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))`
    ];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`TO_CHAR(cs.date::date, 'YYYY-MM') >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`TO_CHAR(cs.date::date, 'YYYY-MM') <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth && !skipMonth) {
      conditions.push(`TO_CHAR(cs.date::date, 'YYYY-MM') = $${idx.value++}`);
      params.push(filters.month);
    }

    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cl.id');

    return { where: `WHERE ${conditions.join(' AND ')}`, params };
  }

  private assignmentWhereClause(filters: ReportFilters) {
    const conditions: string[] = [`a.status = 'published'`];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`TO_CHAR(a.created_at, 'YYYY-MM') >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`TO_CHAR(a.created_at, 'YYYY-MM') <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth) {
      conditions.push(`TO_CHAR(a.created_at, 'YYYY-MM') = $${idx.value++}`);
      params.push(filters.month);
    }

    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cl.id');

    return { where: `WHERE ${conditions.join(' AND ')}`, params };
  }

  private salaryWhereClause(filters: ReportFilters, skipMonth = false) {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`w.month >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`w.month <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth && !skipMonth) {
      conditions.push(`w.month = $${idx.value++}`);
      params.push(filters.month);
    }

    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cl.id');

    return { where: `WHERE ${conditions.join(' AND ')}`, params };
  }

  // Implementation of new reports
  async getClassStudentsStats(filters: ReportFilters): Promise<any[]> {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cl.id');

    const where = `WHERE ${conditions.join(' AND ')}`;

    // Fetch classes
    const classes = await this.ds.query(
      `SELECT
         cl.id AS "classId",
         cl.class_code AS "classCode",
         cl.class_name AS "className",
         ct.name AS "centerName"
       FROM classes cl
       LEFT JOIN centers ct ON ct.id = cl.center_id
       ${where}
       ORDER BY cl.class_code ASC`,
      params,
    );

    // Fetch enrolled students based on month filter if present
    const studentConditions: string[] = ['1=1'];
    const studentParams: any[] = [];
    const sIdx = { value: 1 };

    if (filters.month) {
      const startOfMonth = `${filters.month}-01`;
      const parts = filters.month.split('-');
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      const lastDay = new Date(y, m, 0).getDate();
      const endOfMonth = `${filters.month}-${String(lastDay).padStart(2, '0')}`;

      studentConditions.push(`cs.joined_date <= $${sIdx.value++}::date`);
      studentParams.push(endOfMonth);

      studentConditions.push(`NOT (cs.status = 'Dropped' AND cs.updated_at::date < $${sIdx.value++}::date)`);
      studentParams.push(startOfMonth);
    }

    if (filters.centerId) {
      studentConditions.push(`cl.center_id = $${sIdx.value++}`);
      studentParams.push(filters.centerId);
    }
    this.applyClassFilters(filters, studentConditions, studentParams, sIdx, 'cl.id');

    const studentWhere = `WHERE ${studentConditions.join(' AND ')}`;
    const enrolledStudents = await this.ds.query(
      `SELECT
         cs.class_id AS "classId",
         s.id AS "studentId",
         s.student_id AS "studentCode",
         CONCAT(s.last_name, ' ', s.first_name) AS "studentName",
         s.mobile AS "mobile",
         s.birthdate AS "birthdate",
         cs.status AS "status",
         cs.joined_date AS "joinedDate",
         cs.updated_at AS "updatedAt"
       FROM class_students cs
       JOIN students s ON s.id = cs.student_id
       LEFT JOIN classes cl ON cl.id = cs.class_id
       ${studentWhere}
       ORDER BY cs.joined_date DESC, s.last_name ASC`,
      studentParams,
    );

    // Group students by class
    const studentsByClassMap = new Map<string, any[]>();
    for (const s of enrolledStudents) {
      if (!studentsByClassMap.has(s.classId)) {
        studentsByClassMap.set(s.classId, []);
      }

      // Determine status in selected month
      let statusInMonth = s.status;
      if (filters.month && s.status === 'Dropped') {
        const parts = filters.month.split('-');
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        const lastDay = new Date(y, m, 0).getDate();
        const endOfMonth = new Date(y, m - 1, lastDay, 23, 59, 59);
        const dropDate = new Date(s.updatedAt);
        if (dropDate > endOfMonth) {
          statusInMonth = 'Active';
        }
      }

      studentsByClassMap.get(s.classId)!.push({
        studentId: s.studentId,
        studentCode: s.studentCode,
        studentName: s.studentName,
        mobile: s.mobile,
        birthdate: s.birthdate,
        status: statusInMonth,
        joinedDate: s.joinedDate,
        updatedAt: s.updatedAt,
      });
    }

    // Map stats back to classes
    return classes.map((cl: any) => {
      const list = studentsByClassMap.get(cl.classId) || [];
      const activeCount = list.filter(s => s.status === 'Active').length;
      const droppedCount = list.filter(s => s.status === 'Dropped').length;
      return {
        ...cl,
        activeCount,
        droppedCount,
        totalCount: activeCount + droppedCount,
        students: list,
      };
    });
  }

  async getSaleOrdersReport(filters: ReportFilters): Promise<any[]> {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`b.month >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`b.month <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth) {
      conditions.push(`b.month = $${idx.value++}`);
      params.push(filters.month);
    }
    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'bi.class_id');

    const where = `WHERE ${conditions.join(' AND ')}`;

    const rows = await this.ds.query(
      `SELECT
         b.id AS "billId",
         b.status AS "billStatus",
         CONCAT(s.last_name, ' ', s.first_name) AS "fullName",
         COALESCE(b.bill_code, b.id::varchar) AS "saleOrderId",
         -- Receipt ID trên báo cáo dùng chung mã Sale Order (YYMM + 6 số thứ tự trong tháng)
         COALESCE(b.bill_code, b.id::varchar) AS "receiptId",
         b.receipt_code AS "receiptCode",
         b.payment_date AS "receiptDate",
         COALESCE(b.payment_date, b.billing_end_date) AS "saleReceiptDate",
         b.payment_method AS "paymentMethod",
         b.billing_end_date AS "dueDate",
         CASE
           WHEN b.paid_amount > 0 AND b.paid_amount < b.total_amount THEN 'Yes'
           ELSE 'No'
         END AS "splitPayments",
         b.status AS "saleOrderStatus",
         b.created_at AS "submitDate",
         s.student_id AS "studentCode",
         COALESCE(MAX(bi.class_name) || ' - ' || MAX(bi.course_name) || ' (' || MAX(bi.level_name) || ')', '') AS "productItemName",
         b.total_amount AS "receiptAmount",
         SUM(bi.total_amount)::numeric AS "netAmount",
         bi.rate AS "netPrice",
         b.created_at AS "dateCreated",
         b.paid_amount AS "paidAmount",
         SUM(bi.sessions_count)::int AS "quantity",
         SUM(bi.sessions_count)::int AS "serviceDurationValue",
         b.month AS "month",
         s.student_id AS "studentId",
         cl.class_code AS "classCode",
         cl.class_name AS "className",
         b.total_amount AS "totalAmount",
         tpr.transfer_content AS "transferContent",
         tpr.status AS "paymentRequestStatus"
       FROM student_monthly_bills b
       JOIN students s ON s.id = b.student_id
       LEFT JOIN student_monthly_bill_items bi ON bi.bill_id = b.id
       LEFT JOIN classes cl ON cl.id = bi.class_id
       LEFT JOIN tuition_payment_requests tpr ON tpr.bill_id = b.id
       ${where}
       GROUP BY b.id, s.id, bi.class_id, bi.rate, cl.id, tpr.id
       ORDER BY b.month DESC, COALESCE(b.bill_code, b.id::varchar) ASC, "productItemName" ASC`,
      params,
    );
    return rows;
  }

  async getStudentAttendanceReport(filters: ReportFilters): Promise<any[]> {
    const conditions: string[] = [
      `(cs.status = '${SessionStatus.COMPLETED}' OR cs.attendance_locked = true OR (cs.status = '${SessionStatus.SCHEDULED}' AND cs.date <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date))`
    ];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`TO_CHAR(cs.date::date, 'YYYY-MM') >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`TO_CHAR(cs.date::date, 'YYYY-MM') <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth) {
      conditions.push(`TO_CHAR(cs.date::date, 'YYYY-MM') = $${idx.value++}`);
      params.push(filters.month);
    }
    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cl.id');

    const where = `WHERE ${conditions.join(' AND ')}`;
    return this.ds.query(
      `SELECT
         s.id AS "studentId",
         s.student_id AS "studentCode",
         CONCAT(s.last_name, ' ', s.first_name) AS "studentName",
         cl.class_code AS "classCode",
         cl.class_name AS "className",
         COUNT(sa.id)::int AS "totalSessions",
         COUNT(sa.id) FILTER (WHERE sa.is_present = true)::int AS "presentCount",
         COUNT(sa.id) FILTER (WHERE sa.is_present = false)::int AS "absentCount",
         ROUND(AVG(NULLIF(regexp_replace(replace(sa.evaluation_score, ',', '.'), '[^0-9.]', '', 'g'), '')::numeric), 1) AS "avgEvaluationScore"
       FROM student_attendance sa
       JOIN class_sessions cs ON cs.id = sa.class_session_id
       JOIN classes cl ON cl.id = cs.class_id
       JOIN students s ON s.id = sa.student_id
       ${where}
       GROUP BY s.id, s.student_id, s.last_name, s.first_name, cl.id, cl.class_code, cl.class_name
       ORDER BY "absentCount" DESC, s.last_name ASC`,
      params,
    );
  }

  async getStudentDebtsReport(filters: ReportFilters): Promise<any[]> {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    const idx = { value: 1 };

    if (filters.startMonth) {
      conditions.push(`b.month >= $${idx.value++}`);
      params.push(filters.startMonth);
    }
    if (filters.endMonth) {
      conditions.push(`b.month <= $${idx.value++}`);
      params.push(filters.endMonth);
    }
    if (filters.month && !filters.startMonth && !filters.endMonth) {
      conditions.push(`b.month = $${idx.value++}`);
      params.push(filters.month);
    }
    if (filters.centerId) {
      conditions.push(`cl.center_id = $${idx.value++}`);
      params.push(filters.centerId);
    }
    this.applyClassFilters(filters, conditions, params, idx, 'cs.class_id');

    const where = `WHERE ${conditions.join(' AND ')}`;
    return this.ds.query(
      `SELECT
         s.id AS "studentId",
         s.student_id AS "studentCode",
         CONCAT(s.last_name, ' ', s.first_name) AS "studentName",
         cl.class_code AS "classCode",
         cl.class_name AS "className",
         COALESCE(SUM(b.total_amount), 0)::numeric AS "totalExpected",
         COALESCE(SUM(b.paid_amount), 0)::numeric AS "totalPaid",
         COALESCE(SUM(b.total_amount - b.paid_amount), 0)::numeric AS "debtAmount"
       FROM students s
       JOIN student_monthly_bills b ON b.student_id = s.id
       LEFT JOIN class_students cs ON cs.student_id = s.id AND cs.status = 'Active'
       LEFT JOIN classes cl ON cl.id = cs.class_id
       ${where}
       GROUP BY s.id, s.student_id, s.last_name, s.first_name, cl.id, cl.class_code, cl.class_name
       ORDER BY "debtAmount" DESC`,
      params,
    );
  }
}
