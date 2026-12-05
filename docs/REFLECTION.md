# Part 1: Cloud and PaaS Reflection

**System:** Coolto Cuts Booking System
**Stack:** Node.js + Express on Render (PaaS), Firebase Firestore (managed database), GitHub

## Why we used PaaS (Render) instead of IaaS (a virtual machine)

The Shared Responsibility Model divides the work of running a system between the cloud provider and the customer. How it is divided depends on the service model.

With **IaaS**, such as an AWS EC2 or Google Compute Engine virtual machine, the provider only handles the physical data center, hardware, network and hypervisor. Everything above that is ours: installing and patching the operating system, configuring the firewall, installing Node.js, setting up Nginx, getting an SSL certificate, keeping the app running with a process manager, scaling, monitoring and backups.

With **PaaS**, Render also takes care of the operating system, the runtime, HTTPS, builds, restarts and scaling. What is left for us is the application code, the data, and the configuration (environment variables such as the Firebase key and the staff PIN).

Firestore works the same way for the database. Google runs the database servers, replication and backups. We only design the collections and control who can access them.

| Responsibility | On-premises | IaaS (VM) | PaaS (Render) | Firestore |
|---|---|---|---|---|
| Building, hardware, physical network | Us | Provider | Provider | Provider |
| Virtualization | Us | Provider | Provider | Provider |
| Operating system and patches | Us | Us | Provider | Provider |
| Node.js runtime, web server, HTTPS | Us | Us | Provider | Provider |
| Scaling and restarting the app | Us | Us | Provider | Provider |
| Database servers, replication, backups | Us | Us | - | Provider |
| Application code and booking rules | Us | Us | Us | - |
| Data, access keys, staff PIN | Us | Us | Us | Us |

Our reasons:

1. **Less server work.** There is no machine to log into, patch or secure. Pushing to GitHub triggers a build and deploy on Render, so our time goes into the booking features.
2. **Security handled at the lower layers.** Render gives the `.onrender.com` site HTTPS and keeps the OS and Node.js updated. On a VM, an unpatched OS or an open port would be our problem.
3. **Cost and setup time.** Render's free web service and Firebase's free Spark plan cost nothing and took minutes to set up. A VM needs sizing, a public IP, firewall rules and a process manager, and it is billed while idle.
4. **Reliability.** Render restarts the app if it crashes. Firestore stores data across multiple Google servers automatically.

**Downsides we accepted:** we can't change the OS or install system packages, the free Render service sleeps after about 15 minutes of no traffic (the first request after that is slow), and both Render and Firebase are tied to one provider. For a small salon booking system these are acceptable.

**What remains our responsibility:**
- Validating input. For example, the API rejects bookings on Sundays, in the past, or in a slot that is already taken.
- Keeping the Firebase service account key out of GitHub. It is stored as a Render environment variable, and the key file is in `.gitignore`.
- Protecting customer phone numbers and photos. Only the staff page, which requires a PIN, can read them.
- Locking Firestore so browsers can't access it directly. All access goes through our server.

## System diagram

![System diagram](system-diagram.svg)

```mermaid
flowchart LR
  B["Browser / Postman"] -- "HTTPS GET/POST" --> A
  subgraph R["Render (PaaS) Web Service"]
    A["Node.js + Express<br/>booking page, staff page, REST API"]
  end
  A -- "firebase-admin SDK" --> D[("Firebase Firestore<br/>hairstyles, bookings")]
  D -- documents --> A
  A -- JSON --> B
  G["GitHub repo"] -- "push = deploy" --> R
```

**Example flow (booking an appointment):**
1. The customer picks a hairstyle from the photo list. The page calls `GET /api/slots` to show the open times for the chosen date and stylist.
2. The customer fills in their details, optionally attaches a reference photo, and the page sends `POST /api/bookings`.
3. Express validates the input. In a Firestore transaction, it reads that stylist's bookings for the day and checks that the new time doesn't overlap one, then saves the booking.
4. Express returns `201 Created` with a reference number. If someone took the slot first, it returns `409 Conflict` instead.
