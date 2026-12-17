export type UUID = string;
export type ModuleKey = "home" | "books" | "crm" | "people" | "inventory" | "desk" | "projects" | "cliq" | "mail" | "reports" | "calendar" | "files" | "settings";
export type RoleKey = "super_admin" | "admin" | "manager" | "accountant" | "sales" | "employee" | "support_agent" | "viewer";
export type TaxType = "CGST_SGST" | "IGST" | "EXEMPT" | "ZERO_RATED";
export type BaseRecord = { id: UUID; organisationId: UUID; createdAt: string; updatedAt: string; archivedAt?: string | null };
export type OrgContext = { organisationId: UUID; organisationName: string; workspaceId: UUID; workspaceName: string; branchId?: UUID; branchName?: string; currency: string; timeZone: string; role: RoleKey; permissions: string[] };
export type TaxSettings = { gstEnabled: boolean; defaultRate: number; gstin: string; placeOfSupply: string; financialYearStartMonth: number; currency: string; taxMode: TaxType };
export type AuditEvent = { id: UUID; organisationId: UUID; actor: string; action: string; entity: string; entityId: UUID; occurredAt: string; summary: string };
export type Party = BaseRecord & { name: string; type: "Customer" | "Vendor"; email: string; phone: string; gstin: string; city: string; balance: string; paymentTerms: string };
export type CatalogItem = BaseRecord & { name: string; sourceModule?: "books" | "inventory"; sku: string; kind: "Product" | "Service"; unit: string; hsnSac: string; taxRate: number; price: string; cost: string; stock: number; reorderPoint: number };
export type InvoiceLine = { itemId?: UUID; description: string; quantity: number; unitPrice: string; taxRate: number; taxType: TaxType; hsnSac?: string };
export type Invoice = BaseRecord & { number: string; customerId?: UUID; customer: string; issuedOn: string; dueOn: string; status: "Draft" | "Sent" | "Partially paid" | "Paid" | "Overdue" | "Void"; subtotal: string; tax: string; cgst?: string; sgst?: string; igst?: string; total: string; paid: string; taxType: TaxType; lines?: InvoiceLine[]; sourceDealId?: string };
export type Estimate = BaseRecord & { number: string; customerId?: UUID; customer: string; date: string; validUntil: string; status: "Draft" | "Sent" | "Accepted" | "Rejected" | "Converted"; subtotal?: string; tax?: string; taxType?: TaxType; lines?: InvoiceLine[]; total: string };
export type Bill = BaseRecord & { number: string; vendorId?: UUID; vendor: string; description?: string; billDate: string; dueDate: string; status: "Draft" | "Open" | "Partially paid" | "Paid" | "Overdue"; subtotal?: string; tax?: string; taxType?: TaxType; total: string; paid: string };
export type Expense = BaseRecord & { date: string; category: string; description: string; submittedBy: string; status: "Draft" | "Submitted" | "Approved" | "Rejected" | "Paid"; amount: string; tax: string; total?: string }
export type Payment = BaseRecord & { reference: string; partyId?: UUID; invoiceId?: UUID; party: string; direction: "Received" | "Paid"; date: string; method: string; amount: string; allocated: string; status: "Unallocated" | "Partially allocated" | "Allocated" };
export type JournalEntry = BaseRecord & { number: string; date: string; memo: string; status: "Draft" | "Posted" | "Reversed"; debit: string; credit: string };
export type Lead = BaseRecord & { name: string; company: string; email: string; source: string; owner: string; status: "New" | "Contacted" | "Qualified" | "Disqualified" | "Converted"; score: number };
export type Deal = BaseRecord & { name: string; account: string; stage: "Qualification" | "Needs analysis" | "Proposal" | "Negotiation" | "Won" | "Lost"; value: string; probability: number; owner: string; closeDate: string };
export type CRMContact = BaseRecord & { name: string; email: string; phone: string; role: string; accountId?: UUID; account: string };
export type SalesActivity = BaseRecord & { type: "Call" | "Email" | "Meeting" | "Task"; subject: string; record: string; recordId?: UUID; owner: string; due: string; status: "Upcoming" | "Completed"; notes?: string };
export type Employee = BaseRecord & { name: string; title: string; department: string; manager: string; email: string; status: "Active" | "On leave" | "Inactive"; location: string; salaryBand: string };
export type Department = BaseRecord & { name: string; head: string; employeeCount: number };
export type AttendanceRecord = BaseRecord & { employeeId?: UUID; employee: string; date: string; checkIn?: string; checkOut?: string; status: "Present" | "On leave" | "Absent" | "Remote"; mode?: string };
export type PayrollLiteRecord = BaseRecord & { employeeId: UUID; period: string; grossBand: string; status: string; currency: string };
export type LeaveRequest = BaseRecord & { employee: string; type: string; from: string; to: string; days: number; status: "Pending" | "Approved" | "Rejected"; approver: string };
export type Warehouse = BaseRecord & { name: string; code: string; city: string; state: string; stateCode: string };
export type StockMovement = BaseRecord & { item: string; warehouse: string; itemId?: UUID; warehouseId?: UUID; type: "Receipt" | "Issue" | "Transfer in" | "Transfer out" | "Adjustment"; quantity: number; reference: string; reason: string; occurredAt: string };
export type PurchaseOrder = BaseRecord & { number: string; vendorId?: UUID; itemId?: UUID; warehouseId?: UUID; vendor: string; expectedOn: string; status: "Draft" | "Ordered" | "Part received" | "Received"; total: string; received: number; ordered: number };
export type Ticket = BaseRecord & { key: string; subject: string; customer: string; requester: string; queue: string; assignee: string; priority: "Low" | "Normal" | "High" | "Urgent"; status: "Open" | "In progress" | "Pending customer" | "Resolved" | "Closed"; firstResponseDue: string; resolutionDue: string; updatedAt: string; sourceMailId?: string };
export type DeskComment = BaseRecord & { ticketId: UUID; author: string; body: string; kind: "Reply" | "Internal note"; occurredAt: string };
export type Project = BaseRecord & { key: string; name: string; owner: string; customer: string; status: "On track" | "At risk" | "Complete"; progress: number; dueDate: string; members: number };
export type Milestone = BaseRecord & { projectId?: UUID; project: string; title: string; dueDate: string; status: "Planned" | "In progress" | "Complete"; owner?: string };
export type Task = BaseRecord & { key: string; title: string; project: string; assignee: string; status: "Backlog" | "In progress" | "Review" | "Done"; priority: "Low" | "Medium" | "High"; dueDate: string; estimate: number };
export type TimeEntry = BaseRecord & { taskId?: UUID; task: string; user: string; hours: number; date: string; notes: string; status: "Submitted" | "Approved" | "Rejected"; billable: boolean };
export type ChatChannel = BaseRecord & { name: string; visibility: "Public" | "Private"; topic: string; memberCount: number };
export type ChatMessage = BaseRecord & { channel: string; sender: string; text: string; occurredAt: string; threadCount: number };
export type MailMessage = BaseRecord & { from: string; fromName: string; subject: string; preview: string; receivedAt: string; folder: "Inbox" | "Sent" | "Drafts"; unread: boolean; linkedRecord?: string };
export type DemoState = { parties: Party[]; items: CatalogItem[]; warehouses: Warehouse[]; invoices: Invoice[]; estimates: Estimate[]; bills: Bill[]; expenses: Expense[]; payments: Payment[]; journals: JournalEntry[]; leads: Lead[]; contacts: CRMContact[]; deals: Deal[]; activities: SalesActivity[]; employees: Employee[]; departments: Department[]; attendance: AttendanceRecord[]; payrollLite: PayrollLiteRecord[]; leaveRequests: LeaveRequest[]; movements: StockMovement[]; purchaseOrders: PurchaseOrder[]; tickets: Ticket[]; comments: DeskComment[]; projects: Project[]; milestones: Milestone[]; tasks: Task[]; timeEntries: TimeEntry[]; channels: ChatChannel[]; messages: ChatMessage[]; mail: MailMessage[]; audit: AuditEvent[] };
export type CreateRecordInput = { module: ModuleKey; entity: string; values: Record<string, unknown> };
export type ApiError = { code: string; message: string; correlationId?: string };

export const MODULE_PERMISSIONS: Record<ModuleKey, string[]> = {
  home: ["home:read"], books: ["books:read"], crm: ["crm:read"], people: ["people:read"], inventory: ["inventory:read"], desk: ["desk:read"], projects: ["projects:read"], cliq: ["cliq:read"], mail: ["mail:read"], reports: ["reports:read"], calendar: ["calendar:read"], files: ["files:read"], settings: ["settings:read"],
};

export const INDIAN_BUSINESS_DEFAULTS: TaxSettings = { gstEnabled: true, defaultRate: 18, gstin: "29AABCU9603R1ZM", placeOfSupply: "Karnataka", financialYearStartMonth: 4, currency: "INR", taxMode: "CGST_SGST" };

export * from "./business";
