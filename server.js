const express = require("express");
const cors = require("cors");
const cassandra = require("cassandra-driver");
const { performance } = require("perf_hooks");

const app = express();
const PORT = process.env.PORT || 3000;
const CASSANDRA_KEYSPACE = "webdemo";
const CASSANDRA_CLIENT_PORT = 9042;
let demoEventCount = 0;

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

const client = new cassandra.Client({
  contactPoints: ["127.0.0.1"],
  localDataCenter: "datacenter1",
  keyspace: CASSANDRA_KEYSPACE,
});

app.get("/", (req, res) => {
  res.sendFile(`${__dirname}/index.html`);
});

app.get("/api/health", async (req, res) => {
  try {
    await client.execute("SELECT now() FROM system.local");

    res.json({
      cassandra: {
        status: "UP",
        mode: "Single-node Docker demo",
        clientPort: CASSANDRA_CLIENT_PORT,
        keyspace: CASSANDRA_KEYSPACE,
      },
      hbase: {
        status: "MODEL_ONLY",
        reason:
          "HBase bu demoda canlı çalıştırılmıyor; row key + column family modeli gösteriliyor.",
      },
      metrics: {
        eventCount: demoEventCount,
      },
    });
  } catch (error) {
    res.status(500).json({
      cassandra: {
        status: "DOWN",
        error: error.message,
      },
    });
  }
});

app.post("/api/events", async (req, res) => {
  try {
    const { eventType, productId, pageUrl } = req.body;

    const userId = "user_101";
    const now = new Date();

    const cassandraDate = cassandra.types.LocalDate.fromDate(now);
    const readableDate = now.toISOString().split("T")[0];

    const query = `
      INSERT INTO user_events
      (user_id, event_date, created_at, event_type, product_id, page_url)
      VALUES (?, ?, ?, ?, ?, ?)
    `;

    const writeStartedAt = performance.now();

    await client.execute(
      query,
      [userId, cassandraDate, now, eventType, productId, pageUrl],
      { prepare: true }
    );

    const writeLatency = `${Math.round(performance.now() - writeStartedAt)} ms`;
    demoEventCount += 1;

    const hbaseRepresentation = {
      table: "web_events",
      rowKey: `${userId}#${readableDate}#${now.getTime()}`,
      columnFamily: "info",
      columns: {
        "info:event_type": eventType,
        "info:product_id": productId,
        "info:page_url": pageUrl,
        "info:created_at": now.toISOString(),
      },
    };

    res.json({
      message: "Event backend tarafından alındı ve Cassandra'ya yazıldı.",
      webFlow: "Frontend -> REST API -> Backend -> Cassandra Driver -> Cassandra",
      writeLatency,
      eventCount: demoEventCount,
      cassandraData: {
        userId,
        eventDate: readableDate,
        createdAt: now.toISOString(),
        eventType,
        productId,
        pageUrl,
      },
      hbaseRepresentation,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Event yazılırken hata oluştu.",
      error: error.message,
    });
  }
});

app.get("/api/events/:userId/:eventDate", async (req, res) => {
  try {
    const { userId, eventDate } = req.params;

    const cassandraDate = cassandra.types.LocalDate.fromString(eventDate);

    const query = `
      SELECT *
      FROM user_events
      WHERE user_id = ?
      AND event_date = ?
    `;

    const result = await client.execute(
      query,
      [userId, cassandraDate],
      { prepare: true }
    );

    res.json({
      message: "Cassandra'dan eventler okundu.",
      rows: result.rows,
    });
  } catch (error) {
    res.status(500).json({
      message: "Eventler okunurken hata oluştu.",
      error: error.message,
    });
  }
});

app.listen(PORT, (error) => {
  if (error) {
    console.error(`Backend başlatılamadı: ${error.message}`);
    process.exit(1);
  }

  console.log(`Backend çalışıyor: http://localhost:${PORT}`);
});
