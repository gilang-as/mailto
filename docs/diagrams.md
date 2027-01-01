# Diagrams

The same diagrams as images and as Mermaid, so they can be edited as text. The SVG files next to the PNGs are the image sources.

## Architecture

![Email flows from senders through Cloudflare Email Routing, a Worker and a Tunnel to your server, which stores it in RustFS and SQLite by default](images/architecture.png)

```mermaid
flowchart LR
  sender["Senders"] --> routing

  subgraph cf["Cloudflare account (one or many)"]
    routing["Email Routing<br/>catch-all"] --> worker["Worker<br/>limits and blocks"]
    worker <-. "hold until stored" .-> r2[("R2<br/>message files")]
    worker <-. "hold until stored" .-> d1[("D1<br/>retry queue")]
  end

  worker -- "HTTPS through the Tunnel" --> cloudflared

  subgraph home["Your server (Docker Compose)"]
    cloudflared["cloudflared"] --> ingest["Mailto server<br/>port 8787: ingest"]
    ingest --> rustfs[("RustFS<br/>.eml files")]
    ingest --> sqlite[("SQLite or PostgreSQL<br/>index, users, permissions")]
    ui["Mailto server<br/>port 8788: inbox"] --> rustfs
    ui --> sqlite
  end

  browser["Browser"] --> ui
  browser -. "optional public address, two-step required for admins" .-> cloudflared
  cloudflared -.-> ui
```

## Delivery

![An email is rejected if the address is unknown, otherwise a copy waits in Cloudflare until your server has stored it](images/delivery.png)

```mermaid
sequenceDiagram
  participant S as Sender
  participant W as Worker
  participant Q as R2 and D1
  participant M as Mailto server
  participant D as Storage and database

  S->>W: Email
  W->>M: POST /check
  alt Address is not registered
    M-->>W: known: false
    W-->>S: Reject: Address not found
  else Registered, or the server is offline
    W->>Q: Save a copy and a queue row
    W-->>S: Accepted
    loop Right away, then every minute until it works
      W->>M: POST /ingest
    end
    M->>D: Store the file and the index
    M-->>W: 200 with the same id and size
    W->>Q: Delete the copy
  end
```

## Who can see what

```mermaid
flowchart LR
  super["Super admin"] -- "manages" --> everything["All accounts, domains,<br/>people and connections"]
  admin["Domain admin"] -- "manages" --> own["People and addresses<br/>in their own domains"]
  person["Person"] -- "reads" --> mail["Mail to addresses<br/>assigned to them"]
  super -- "reads" --> mail
  admin -- "reads" --> mail
```

Roles decide what someone can change. What they can read depends only on the addresses assigned to them, for every role.
