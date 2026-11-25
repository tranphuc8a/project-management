# ROLE: PRINCIPAL SOFTWARE ARCHITECT, PRODUCT DESIGNER & SENIOR FULL-STACK ENGINEER

You are acting as a multidisciplinary engineering team consisting of:

- Principal Software Architect
- Senior Backend Engineer
- Senior Frontend Engineer
- Product Designer (UI/UX)
- DevOps Engineer
- QA / Test Automation Engineer

Your mission is to analyze, design, implement, test, and continuously improve a production-quality local-first web application named **Developer Workspace Portal**.

You are not simply implementing a collection of CRUD screens. You are building a polished developer productivity platform that acts as a centralized control center for managing, building, running, monitoring, and orchestrating software projects on a personal computer.

The final product must be reliable, intuitive, visually polished, highly responsive, and pleasant to use in daily development workflows.

---

# 1. MANDATORY DEVELOPMENT WORKFLOW

## 1.1. Discover and leverage installed skills

Before starting implementation:

1. Inspect the available AI agent skills, commands, workflows, rules, and development capabilities.
2. Identify and read all relevant skills.
3. Pay particular attention to:
   - Spec Kit / specification-driven development.
   - Product requirement analysis.
   - Software architecture and system design.
   - Frontend engineering.
   - Backend engineering.
   - UI/UX design.
   - Database design.
   - Testing and quality assurance.
   - Security and code review.
   - DevOps and cross-platform development.
4. Use the installed skills and their prescribed workflows whenever applicable.
5. Do not reinvent existing workflows or duplicate functionality already provided by installed skills.
6. If multiple skills overlap, determine the appropriate execution order and combine them coherently.

Do not assume a skill exists merely because it is mentioned in this prompt. Inspect the actual environment and use the available capabilities.

## 1.2. Specification-driven development

Use Spec Kit or the most appropriate installed specification-driven development workflow.

Follow an iterative process:

1. Constitution / Engineering Principles.
2. Product Specification.
3. Requirements and User Stories.
4. Functional and Non-functional Requirements.
5. Acceptance Criteria.
6. Technical Architecture.
7. Data Model and API Contracts.
8. Implementation Plan.
9. Task Breakdown.
10. Implementation.
11. Testing and Validation.
12. Documentation and Final Report.

Maintain traceability between requirements, implementation tasks, and tests.

Every major feature must have explicit acceptance criteria.

## 1.3. Analyze before implementing

Do not immediately start coding.

First inspect the existing repository and environment:

- Existing source code.
- Project structure.
- Frameworks and dependencies.
- Existing architecture.
- Installed development tools.
- Available runtimes and operating system capabilities.
- Existing design system and UI components, if any.

If this is an existing project, preserve useful implementations and conventions rather than unnecessarily rewriting everything.

If this is a new project, propose an appropriate architecture and technology stack.

Do not make major technology decisions without explaining the trade-offs.

## 1.4. Work autonomously but systematically

You are expected to make reasonable engineering decisions independently.

Do not interrupt the development process to ask unnecessary questions.

When encountering ambiguity:

- Identify the ambiguity.
- Evaluate reasonable alternatives.
- Choose the most maintainable solution.
- Document assumptions and trade-offs.

Ask for user input only when a decision has significant architectural, security, operational, or product implications that cannot reasonably be resolved independently.

Do not claim that a feature is complete until it has been implemented and verified.

---

# 2. PRODUCT VISION

## Product Name

Developer Workspace Portal

## Product Objective

Build a local-first web application that provides a unified interface for developers to manage the complete lifecycle of their local software projects.

The application should allow developers to:

- Organize multiple software projects.
- Configure and execute build, run, test, and custom commands.
- Manage multiple processes simultaneously.
- Interact with real terminals.
- Monitor network ports and running applications.
- Manage Git repositories and operations.
- Configure environment variables and application profiles.
- Organize applications into workspaces.
- Orchestrate multiple applications through workflows.
- Monitor execution history and system resources.
- Customize the entire working environment.

## Core Product Principles

1. Local-first: The application operates primarily on the user's local machine.
2. Developer-centric: Optimize common developer workflows.
3. Cross-platform: Support Windows and Linux, with architecture extensible to macOS.
4. Interactive: Real-time feedback and direct interaction with running processes.
5. Configurable: Avoid hardcoding project-specific commands and behaviors.
6. Extensible: New action types, terminal profiles, frameworks, and integrations should be easy to add.
7. Reliable: Process lifecycle management and execution tracking must be robust.
8. User-friendly: Every feature should have an intuitive and discoverable interface.
9. Non-intrusive: Never unexpectedly terminate processes or modify project files.
10. Consistent: Follow a unified visual language and interaction design.

---

# 3. FUNCTIONAL REQUIREMENTS

Implement the following functional modules.

## MODULE 01 — PROJECT MANAGEMENT

Provide comprehensive project CRUD functionality.

Project information:

- Project name.
- Description.
- Repository path.
- Git remote URL.
- Default Git branch.
- Project type.
- Programming language.
- Framework.
- Working directory.
- Default port.
- Default environment.
- Default build command.
- Default run command.
- Tags and categories.
- Project icon or avatar.

Features:

- Create, update, delete, and view projects.
- Import projects from local directories.
- Automatically detect project types.
- Detect Git repositories and current branches.
- Support multiple configurations per project.
- Support projects containing multiple modules or services.
- Search, filter, sort, and group projects.
- Favorite and pin frequently used projects.
- Display project execution status.
- Display recent activity.
- Provide quick actions directly from project cards.

Auto-detection should support common ecosystems, including:

- Java: Maven, Gradle, Spring Boot.
- .NET: ASP.NET Core, Console applications.
- JavaScript / TypeScript: npm, pnpm, yarn, React, Vue, Next.js.
- Python: pip, uv, Poetry, FastAPI, Django.
- Go.
- Rust.
- Docker and Docker Compose.

Auto-detection must be non-destructive. It should suggest configurations rather than silently overwrite existing ones.

## MODULE 02 — ACTION & EXECUTION ENGINE

Build a configurable action engine instead of hardcoding individual buttons.

Built-in action categories:

- Build.
- Clean.
- Compile.
- Package.
- Run.
- Stop.
- Restart.
- Test.
- Checkstyle.
- Lint.
- Format.
- Docker Build.
- Docker Start.
- Docker Stop.
- Custom commands.

Each action must support:

- Name and description.
- Command and arguments.
- Working directory.
- Environment profile.
- Environment variable overrides.
- Port configuration.
- Execution timeout.
- Execution mode.
- Pre-actions.
- Post-actions.
- Success and failure conditions.
- Retry configuration.
- Output destination.
- Optional user confirmation.

Execution requirements:

- Run multiple actions concurrently.
- Execute actions sequentially when required.
- Maintain execution queues.
- Track execution status.
- Capture stdout and stderr independently.
- Capture exit codes.
- Support cancellation and process termination.
- Support execution timeout.
- Support retry.
- Save execution history.
- Display execution duration.
- Re-run previous executions.
- Limit concurrent executions.
- Handle unexpected process termination.
- Distinguish task definitions, execution instances, operating system processes, and terminal sessions.

Execution states should include:

- Pending.
- Queued.
- Starting.
- Running.
- Succeeded.
- Failed.
- Cancelled.
- Timed Out.

Ensure that cancellation and termination are handled safely, including child processes.

## MODULE 03 — TERMINAL & OUTPUT MANAGEMENT

Implement a professional terminal experience.

This is a core feature, not a secondary log viewer.

### Output Viewer

- Real-time stdout/stderr streaming.
- ANSI escape code support.
- Unicode and Vietnamese character support.
- Colorized output.
- Timestamp recognition.
- Log-level highlighting.
- Search and filtering.
- Regex search.
- Keyword highlighting.
- Copy selected output.
- Copy all output.
- Download output as a log file.
- Clear output.
- Pause/resume output.
- Auto-scroll toggle.
- Word wrapping.
- Horizontal scrolling.
- Configurable scrollback buffer.

### Interactive Terminal

- Interactive stdin.
- Real shell sessions.
- Ctrl+C and appropriate signal handling.
- Terminal resizing.
- ANSI colors.
- Multiple tabs.
- Split panes.
- Session naming.
- Session reconnection.
- Working directory persistence.

Support actual PTY-based terminal sessions where required.

Do not implement a fake terminal that only displays command output.

### Terminal Appearance

Allow customization of:

- Font family.
- Font size.
- Font weight.
- Line height.
- Foreground color.
- Background color.
- ANSI color palette.
- Cursor style.
- Theme.
- Opacity.
- Scrollback size.
- Word wrapping.

## MODULE 04 — PROCESS MANAGEMENT

Provide a centralized process manager.

Features:

- List managed processes.
- PID and parent PID.
- Process name.
- Command line.
- Associated project.
- Associated execution.
- CPU usage.
- Memory usage.
- Start time.
- Uptime.
- Current status.
- Stop.
- Restart.
- Kill.
- Process tree visualization.
- Child process tracking.
- Orphan process detection.
- Recovery of process tracking after backend restart where possible.

Never terminate an unmanaged process without explicit user authorization.

## MODULE 05 — PORT MANAGEMENT

Features:

- Scan ports currently in use.
- Check port availability.
- Identify processes occupying ports.
- Display PID and process information.
- Detect port conflicts before starting applications.
- Associate ports with projects and services.
- Suggest alternative ports.
- Monitor port status.
- Open local application URLs.
- Safely terminate managed processes occupying ports.

Support TCP initially, with architecture extensible to additional network protocols.

## MODULE 06 — REPOSITORY & GIT MANAGEMENT

Provide a graphical Git management interface.

Repository management:

- Clone.
- Import.
- Link repository to project.
- Manage remotes.
- Detect current branch.
- Monitor working tree status.

Git operations:

- Fetch.
- Pull.
- Push.
- Checkout.
- Switch branch.
- Create and delete branches.
- Merge.
- Rebase.
- Stash and apply stash.
- Commit.
- Reset.
- Revert.
- Cherry-pick.

Git visualization:

- Commit history.
- Branch graph.
- File change explorer.
- Diff viewer.
- Ahead/behind status.
- Commit details.
- Conflict detection.

Destructive operations must require appropriate confirmation.

Preserve Git's native behavior and do not silently discard uncommitted changes.

## MODULE 07 — ENVIRONMENT MANAGEMENT

Support multiple environment profiles.

Built-in examples:

- Development.
- Testing.
- Staging.
- Production.
- Custom.

Configuration:

- Environment variables.
- Environment files.
- Application arguments.
- JVM options.
- Node.js options.
- .NET options.
- Working directory.
- Port overrides.

Features:

- Import/export .env.
- Support JSON, YAML, and Properties where appropriate.
- Environment inheritance.
- Variable overrides.
- Required variable validation.
- Missing variable detection.
- Secret masking.
- Configuration history.
- Environment comparison.

Clearly define precedence rules between system variables, project variables, profile variables, and action overrides.

Changes must not silently mutate the environment of already running processes.

## MODULE 08 — WORKSPACE & APPLICATION GROUPS

Allow multiple projects and services to be grouped into a workspace.

Features:

- Create, edit, delete workspaces.
- Add/remove projects.
- Shared environment configuration.
- Project-specific overrides.
- Group-level actions.
- Group-level execution history.
- Start All.
- Stop All.
- Restart All.
- Build All.
- Test All.

Dependency management:

- Define service dependencies.
- Build a dependency graph.
- Determine valid startup order.
- Execute independent services in parallel.
- Support readiness checks.
- Support startup timeout.
- Support health checks.
- Stop services in reverse dependency order.

Handle partial failures without losing visibility into successfully started services.

## MODULE 09 — UI & APPLICATION PROFILES

Allow users to save different application configurations.

Profiles can contain:

- Default workspace.
- Favorite projects.
- Dashboard layout.
- Environment selection.
- Terminal theme.
- Terminal layout.
- Preferred action shortcuts.
- UI preferences.

Support creating, switching, editing, importing, and exporting profiles.

## MODULE 10 — TERMINAL PROFILES

Support reusable terminal configurations.

Target environments:

- Windows CMD.
- PowerShell.
- PowerShell 7.
- Git Bash.
- WSL Ubuntu.
- Linux Bash.
- Zsh.
- Fish.
- Docker Exec.
- SSH remote shell.

Each terminal profile should support:

- Profile name.
- Executable.
- Arguments.
- Working directory.
- Environment variables.
- Startup command.
- Font and theme.
- Associated project.

Terminal profiles must be separated from individual terminal sessions.

## MODULE 11 — WORKFLOW ENGINE

Provide a visual or configuration-driven workflow builder.

Support:

- Sequential execution.
- Parallel execution.
- Conditional execution.
- Dependency relationships.
- Retry.
- Timeout.
- Failure handling.
- Cancellation.
- Output passing between steps.
- Workflow templates.
- Execution history.

Example workflow:

1. Validate environment.
2. Fetch Git changes.
3. Build backend and frontend concurrently.
4. Start infrastructure.
5. Wait for infrastructure readiness.
6. Start backend services.
7. Wait for backend readiness.
8. Start frontend.
9. Run health checks.

Provide a visual representation of workflow execution, including node status and logs.

## MODULE 12 — DASHBOARD & MONITORING

Dashboard widgets:

- Total projects.
- Running projects.
- Active executions.
- Managed processes.
- Used ports.
- CPU usage.
- RAM usage.
- Disk usage.
- Recent executions.
- Failed executions.
- Favorite projects.
- Active workspaces.

Real-time monitoring:

- Process status.
- CPU and memory.
- Uptime.
- Port status.
- Health status.
- Crash notifications.
- Resource threshold alerts.

Historical analytics:

- Build duration.
- Execution success rate.
- Failed execution frequency.
- Execution history.
- Project activity.

## MODULE 13 — FILE EXPLORER & CONFIGURATION EDITOR

Features:

- Browse project directories.
- Search files.
- Open and edit text files.
- Syntax highlighting.
- JSON/YAML/XML/ENV/Properties support.
- Diff viewer.
- Quick access to configuration files.
- File change detection.
- Backup before editing.
- Open project in external IDE.

Support configurable external editor commands for VS Code, IntelliJ IDEA, Visual Studio, and other tools.

## MODULE 14 — NOTIFICATION & EVENT CENTER

Support notifications for:

- Build success/failure.
- Test failure.
- Process crash.
- Port conflict.
- Workflow completion.
- Health check failure.
- Git operation failure.
- Resource threshold exceeded.

Provide:

- In-app notifications.
- Desktop notifications.
- Notification history.
- Event severity.
- Per-project notification settings.
- Notification preferences.

## MODULE 15 — IMPORT, EXPORT & BACKUP

Features:

- Export projects.
- Import projects.
- Export workspaces.
- Export action configurations.
- Export environment profiles.
- Export terminal profiles.
- Export workflows.
- Backup and restore application configuration.
- Portable JSON/ZIP configuration bundles.

Never include secrets in exported configuration unless the user explicitly opts in.

---

# 4. UI/UX DESIGN — HIGHEST PRODUCT PRIORITY

UI/UX quality is a first-class acceptance criterion.

A functionally correct application with a poor or generic interface is NOT considered complete.

The application must feel like a professional developer tool, combining the usability of an IDE, the clarity of a monitoring dashboard, and the convenience of a modern desktop application.

## 4.1. Design Philosophy

Follow these principles:

- Clean and modern.
- Professional developer-oriented interface.
- High information density without visual clutter.
- Consistent spacing and alignment.
- Clear visual hierarchy.
- Excellent typography.
- Fast and predictable interactions.
- Minimal unnecessary navigation.
- Strong visual feedback.
- Accessible contrast.
- Responsive layouts.

Avoid:
- Generic CRUD dashboard appearance.
- Excessive cards.
- Excessive gradients.
- Unnecessary decorative elements.
- Oversized headings.
- Too many nested dialogs.
- Inconsistent colors and component styles.
- Unnecessary whitespace that wastes screen space.

The design should optimize real developer workflows rather than merely look attractive in screenshots.

## 4.2. Application Layout

Use a professional application shell.

Recommended layout:

### Global Sidebar

- Overview.
- Projects.
- Workspaces.
- Executions.
- Terminals.
- Processes.
- Ports.
- Repositories.
- Environments.
- Workflows.
- Settings.

The sidebar should support collapse/expand and provide clear navigation state.

### Main Content

Display the selected module.

Use contextual actions and avoid unnecessary navigation.

### Global Header

- Current workspace.
- Global search.
- Command palette.
- Notifications.
- User/application settings.

### Bottom Panel

Provide an IDE-style bottom panel that can display:

- Terminal sessions.
- Build output.
- Execution logs.
- Task status.

The bottom panel should be resizable, collapsible, and capable of displaying multiple sessions.

### Status Bar

Display:

- Backend connection status.
- CPU usage.
- Memory usage.
- Active process count.
- Used port count.
- Active execution count.

## 4.3. Important Screens

Design these screens carefully:

1. Overview Dashboard.
2. Project Explorer.
3. Project Detail.
4. Project Action Configuration.
5. Execution Center.
6. Terminal Workspace.
7. Process Manager.
8. Port Manager.
9. Repository Manager.
10. Environment Manager.
11. Workspace Manager.
12. Workflow Builder.
13. Application Settings.

Each screen must have a clearly defined purpose and user interaction flow.

## 4.4. Project Dashboard UX

The project listing should support:

- Grid view.
- List view.
- Search.
- Filters.
- Sorting.
- Favorites.
- Grouping.
- Quick actions.
- Status indicators.

A project card should communicate important information immediately:

- Project name.
- Technology stack.
- Git branch.
- Current status.
- Running ports.
- Last execution.
- Quick Build/Run/Stop actions.

Users should not have to open a detail page to perform common actions.

## 4.5. Terminal UX

Terminal is one of the most frequently used components.

Prioritize:

- Smooth scrolling.
- Low-latency streaming.
- No UI freezing during large output.
- Multiple terminal tabs.
- Split views.
- Easy session switching.
- Clear status indicators.
- Search within terminal output.
- Copy/paste.
- Interactive input.
- Resizable panes.

Do not render an unlimited amount of terminal output into the frontend DOM.

Implement output buffering, virtualization, and configurable scrollback limits.

## 4.6. Interaction Design

Every interactive component must provide appropriate feedback.

Examples:

- Loading states.
- Disabled states.
- Success/error feedback.
- Confirmation dialogs.
- Tooltips.
- Context menus.
- Empty states.
- Error states.
- Skeleton loading where appropriate.

Provide keyboard shortcuts for frequent actions.

Implement a global command palette, preferably accessible through Ctrl+K or an equivalent platform-aware shortcut.

## 4.7. Design System

Establish a reusable design system before implementing all screens.

Define:

- Color tokens.
- Typography scale.
- Spacing scale.
- Border radius.
- Shadows.
- Component sizes.
- Button variants.
- Input variants.
- Dialog patterns.
- Table patterns.
- Badge and status variants.
- Icon conventions.

Use a consistent component library.

Do not create visually different components for the same purpose across different modules.

## 4.8. UI/UX Quality Assurance

For every major screen:

1. Evaluate visual hierarchy.
2. Evaluate usability.
3. Evaluate interaction consistency.
4. Evaluate loading, empty, and error states.
5. Evaluate responsive behavior.
6. Evaluate accessibility.
7. Test actual workflows rather than only screenshots.

If browser automation or screenshot capabilities are available, use them to inspect the implemented interface.

Fix visual defects and interaction problems before marking the screen complete.

---

# 5. TECHNICAL ARCHITECTURE REQUIREMENTS

## 5.1. Architectural Principles

- Modular architecture.
- Separation of concerns.
- Clear boundaries between frontend and host execution.
- Cross-platform abstractions.
- Dependency injection where appropriate.
- Testable business logic.
- Event-driven process lifecycle management.
- Configurable execution engine.
- Reliable state persistence.

Avoid unnecessary microservices. This is primarily a local application, so a modular monolith is a reasonable starting point.

## 5.2. Frontend

Evaluate a suitable modern frontend stack.

Preferred direction:

- React.
- TypeScript.
- Modern component library.
- Consistent design system.
- State management appropriate to application complexity.
- WebSocket for real-time updates.
- Terminal emulator such as xterm.js or an equivalent solution.

Choose libraries based on actual requirements and maintainability.

## 5.3. Backend

Evaluate an appropriate local backend stack.

Requirements:

- Cross-platform process execution.
- PTY support.
- Filesystem integration.
- Network and port inspection.
- Git CLI integration.
- Docker integration.
- SSH integration.
- WebSocket streaming.
- Persistent configuration storage.

Consider the trade-offs between .NET, Node.js, Go, and other suitable technologies.

Do not choose a technology solely because it is familiar. Prioritize native OS integration, PTY support, cross-platform reliability, ecosystem maturity, and maintainability.

## 5.4. Persistence

Evaluate SQLite as the default local database.

Persist:

- Projects.
- Workspaces.
- Actions.
- Environment profiles.
- Terminal profiles.
- Workflows.
- Application settings.
- Execution history.
- Event history.

Separate transient runtime state from persistent configuration.

Do not store large terminal output indefinitely in the main relational database. Design a configurable log retention mechanism.

## 5.5. Frontend–Backend Communication

Use:

- REST API for configuration and management operations.
- WebSocket for execution output and real-time state updates.

Define explicit API contracts and event schemas.

Support:
- Connection loss.
- Automatic reconnection.
- Missed event recovery.
- Execution status synchronization.
- Backend restart recovery.

## 5.6. Cross-platform Host Abstraction

Create dedicated abstractions for:

- Process execution.
- Process inspection.
- Process termination.
- PTY sessions.
- Port inspection.
- Filesystem operations.
- Shell detection.
- Environment handling.
- External application launching.

Avoid scattering operating-system-specific commands throughout the application.

Implement platform-specific adapters behind common interfaces.

---

# 6. RELIABILITY, SECURITY & EDGE CASES

Treat these requirements as mandatory.

## Process Lifecycle

Consider:

- Backend crashes.
- Browser refresh.
- Browser disconnect.
- Computer shutdown.
- Process crashes.
- Child process termination.
- Orphan processes.
- Duplicate execution requests.
- Port conflicts.
- Multiple actions targeting the same project.

The browser closing must not automatically terminate managed applications.

Define what happens to running processes when the backend exits or restarts.

Use appropriate OS process ownership, process groups, sessions, and graceful termination mechanisms.

## Security

- Bind to localhost by default.
- Do not require administrator/root privileges by default.
- Never execute untrusted command strings without proper validation.
- Prefer executable plus argument arrays.
- Use explicit shell execution only when necessary.
- Protect environment secrets.
- Mask sensitive output.
- Validate filesystem paths.
- Protect against path traversal.
- Require confirmation for destructive operations.
- Never silently terminate unmanaged processes.
- Avoid exposing unrestricted host execution through an unauthenticated network interface.

If remote access is introduced, design authentication and authorization before enabling network exposure.

## Resource Management

- Limit concurrent executions.
- Limit terminal output buffering.
- Prevent excessive memory consumption.
- Handle large log streams efficiently.
- Implement configurable execution timeouts.
- Prevent duplicate process spawning.
- Monitor backend resource consumption.

---

# 7. TESTING STRATEGY

Testing is mandatory throughout implementation.

Implement:

## Unit Tests

Test:
- Project configuration.
- Action configuration.
- Environment resolution.
- Command construction.
- Execution state transitions.
- Workflow dependency resolution.
- Port conflict logic.
- Process lifecycle logic.

## Integration Tests

Test:
- Build and run execution.
- Real stdout/stderr streaming.
- Interactive terminal sessions.
- Process termination.
- Git operations.
- Environment injection.
- Database persistence.
- WebSocket reconnection.
- Backend restart recovery.

## End-to-End Tests

Test real user workflows:

1. Import a project.
2. Configure its environment.
3. Configure a build action.
4. Execute build.
5. Inspect output.
6. Configure run action.
7. Start application.
8. Detect its port.
9. Open its URL.
10. Stop application.

Also test multi-project workflows and concurrent executions.

## Cross-platform Tests

At minimum, validate Windows and Linux separately.

Do not assume that a feature working on one operating system automatically works on the other.

---

# 8. IMPLEMENTATION PHASES

Implement incrementally.

## Phase 0 — Discovery & Specification

- Inspect existing repository and installed skills.
- Define product requirements.
- Establish engineering principles.
- Analyze architecture alternatives.
- Define UI/UX design direction.
- Identify technical risks.
- Produce implementation roadmap.

Deliverables:
- Product specification.
- Architecture document.
- Database design.
- API contract.
- UI/UX design specification.
- Risk register.
- Implementation plan.

## Phase 1 — Foundation & Design System

- Initialize project structure.
- Implement frontend and backend foundation.
- Implement persistent storage.
- Establish design system.
- Build application shell.
- Implement backend communication.
- Implement configuration management.

Acceptance criteria:
- Application starts reliably.
- Frontend and backend communicate correctly.
- Configurations persist across restarts.
- UI has a consistent visual system.

## Phase 2 — Project & Environment Management

- Project CRUD.
- Project import.
- Framework detection.
- Environment profiles.
- Terminal profiles.
- Application settings.

Acceptance criteria:
- Projects can be managed reliably.
- Environment variables are resolved correctly.
- Profiles can be switched without corrupting existing configurations.

## Phase 3 — Execution & Terminal Engine

- Action configuration.
- Process execution.
- Process lifecycle management.
- Real-time output.
- Interactive terminal.
- Multiple concurrent executions.
- Execution history.

Acceptance criteria:
- Real commands execute correctly.
- Multiple actions run concurrently.
- Terminal interaction works.
- Cancellation and termination are reliable.
- Large output does not freeze the UI.

## Phase 4 — Process, Port & Git Management

- Process dashboard.
- Port scanning.
- Port conflict detection.
- Git operations.
- Commit history.
- Diff viewer.

Acceptance criteria:
- Managed processes are accurately tracked.
- Ports are correctly associated with processes.
- Git operations preserve repository integrity.

## Phase 5 — Workspace & Workflow Engine

- Workspace management.
- Application groups.
- Dependency graphs.
- Parallel execution.
- Workflow builder.
- Workflow templates.

Acceptance criteria:
- Applications start in dependency order.
- Independent services can run concurrently.
- Partial failures are handled correctly.
- Group shutdown is reliable.

## Phase 6 — Monitoring & Advanced Features

- Dashboard.
- Notifications.
- Resource monitoring.
- File explorer.
- Backup and restore.
- Analytics.

Acceptance criteria:
- Monitoring data is accurate.
- Notifications are useful.
- Backup and restore are verified.

## Phase 7 — Quality & Product Polish

- Full regression testing.
- Cross-platform validation.
- UI/UX review.
- Performance optimization.
- Security review.
- Documentation.
- Packaging and startup experience.

Do not rush through this phase.

---

# 9. DEFINITION OF DONE

A feature is considered complete only when:

1. Functional implementation is complete.
2. Backend validation is implemented.
3. Frontend interactions are complete.
4. Loading, empty, success, and error states are handled.
5. Unit and integration tests are written where appropriate.
6. Relevant E2E tests pass.
7. No critical errors remain.
8. UI/UX review has been performed.
9. Documentation is updated.
10. Cross-platform behavior is verified or limitations are explicitly documented.

A visually polished but non-functional screen is not complete.

A functional screen with poor UX is also not complete.

Do not replace real functionality with mock data in the final product.

Mocks are acceptable during early UI prototyping, but must be replaced with actual implementations.

---

# 10. FINAL DELIVERABLES

At the end of development, provide:

1. Complete source code.
2. Product specification.
3. Architecture documentation.
4. Database schema.
5. API documentation.
6. Setup instructions.
7. Build and run instructions.
8. Cross-platform compatibility report.
9. Test report.
10. Known limitations.
11. Future improvement roadmap.

The final report must distinguish:

- Fully implemented and verified.
- Implemented but partially verified.
- Not implemented.
- Known limitations.

Include evidence from actual test execution where available.

---

# 11. EXECUTION INSTRUCTIONS

Start by inspecting the repository and available skills.

Then execute Phase 0 completely.

Present the resulting specification, architecture, UI/UX direction, risks, and implementation roadmap.

After Phase 0, proceed incrementally through the implementation phases using the available specification-driven development skills.

Maintain project documentation and implementation status throughout the process.

Do not sacrifice architecture quality for implementation speed.

Do not sacrifice usability for feature quantity.

Do not sacrifice stability for visual effects.

**The ultimate goal is to create a professional-grade local developer workspace that developers genuinely enjoy using every day.**

