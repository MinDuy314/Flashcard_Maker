# Q&A and Definition Pairs

> **Source Document:** `unstructured_systems_flashcard_test.docx`

---

### Q1: What is the Two-Phase Commit (2PC) protocol?

**Answer / Definition:**
The Two-Phase Commit (2PC) protocol is an atomic commitment protocol that operates via a coordinator node. In Phase 1, the coordinator requests all participating nodes to prepare. In Phase 2, the coordinator executes the global commit or abort based on unanimous readiness.

---

### Q2: What is the CAP Theorem?

**Answer / Definition:**
The CAP Theorem, also known as Brewer's Theorem, states that any distributed data store can simultaneously guarantee at most two out of three guarantees: Consistency, Availability, and Partition Tolerance. System designers must navigate these theoretical constraints.

---

### Q3: What is Byzantine Fault Tolerance (BFT)?

**Answer / Definition:**
Byzantine Fault Tolerance (BFT) ensures that a distributed network continues to reach valid consensus even when a subset of participating nodes transmit conflicting or fraudulent state updates.

---

### Q4: What is the MESI protocol?

**Answer / Definition:**
The MESI protocol is a cache coherence protocol that maintains cache line consistency by tracking four distinct states: Modified, Exclusive, Shared, and Invalid.

---

### Q5: What is the Translation Lookaside Buffer (TLB)?

**Answer / Definition:**
The Translation Lookaside Buffer (TLB) is a dedicated hardware memory cache that stores recent mappings from virtual memory addresses to physical RAM addresses, optimizing address translation speed.

---

### Q6: What is thrashing?

**Answer / Definition:**
Thrashing occurs when an application's active working memory set exceeds available physical memory. In this pathological state, the operating system continuously swaps memory pages back and forth from secondary disk storage, causing system execution speed to plummet due to page-fault handling consuming CPU time instead of executing useful computational code.

---

### Q7: Concurrent process execution introduces severe race condition risks when multiple threads access shared resources simultaneously.

**Answer / Definition:**
Simultaneous access to shared resources by multiple threads can lead to unpredictable behavior and data corruption. A race condition occurs when the outcome depends on the relative timing of the actions of the threads.

---

### Q8: Operating systems resolve these conflicts using synchronization primitives.

**Answer / Definition:**
Synchronization primitives are used to manage access to shared resources and prevent race conditions. Mutexes and semaphores are common synchronization mechanisms.

---

### Q9: A mutex (mutual exclusion lock) acts as a strict locking mechanism designed to allow only one thread to access a critical section at a time.

**Answer / Definition:**
Mutexes ensure that only one thread can enter a critical section of code at a time. This prevents race conditions by enforcing mutual exclusion.

---

### Q10: Semaphores use a signaling counter mechanism that permits a specified number of concurrent threads to share resource access.

**Answer / Definition:**
Semaphores use a counter to track the number of threads that can access a resource simultaneously. When the counter reaches zero, threads must wait until the counter becomes positive.

---

### Q11: Improper synchronization can result in a deadlock, a critical condition where a set of processes are permanently blocked because each process holds a resource while waiting for another resource held by another process in the chain.

**Answer / Definition:**
A deadlock occurs when processes are unable to proceed because each is waiting for a resource held by another process. This creates a cyclic dependency where no process can proceed.

---

### Q12: System deadlock can only occur if four simultaneous requirements—known as the Coffman Conditions—are met: mutual exclusion, hold and wait, no preemption, and circular wait.

**Answer / Definition:**
The Coffman Conditions are necessary for deadlock to occur. Mutual exclusion ensures that resources are never shared. Hold and wait means threads can hold resources while waiting for others. No preemption prevents a thread from being forcibly released. Circular wait involves a cyclic dependency among threads waiting for resources.

---

### Q13: Real-time schedulers must prevent priority inversion, a hazardous dynamic where a high-priority task is indirectly preempted by a low-priority task that holds a shared lock needed by the high-priority process.

**Answer / Definition:**
Priority inversion occurs when a high-priority task is preempted by a low-priority task that holds a lock needed by the high-priority task. Real-time schedulers must ensure that high-priority tasks are not preempted unless absolutely necessary to avoid priority inversion.

---

