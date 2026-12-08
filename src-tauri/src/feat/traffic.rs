//! Real-throughput probe: whether traffic from a blocked resource actually reaches the
//! client through a node, and at what rate. A latency ping alone cannot tell a usable node
//! from one whose traffic is dropped.

use crate::config::{Config, MixedPort};
use crate::core::handle;
use crate::core::notify::{Refresh, announce};
use anyhow::{Context, Result};
use clash_verge_logging::{Type, logging};
use reqwest::{Client, Proxy, StatusCode};
use serde::Serialize;
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// A probe runs for at most ten seconds: it stops at whichever comes first, the whole
/// reference file or the window.
const WINDOW: Duration = Duration::from_secs(10);
/// Bound on any accepted reference file, so a truncated transfer cannot run on forever.
const MAX_BYTES: u64 = 100 * 1000 * 1000;
/// Only these Cachefly test files are probed; any other address is ignored.
const CACHEFLY_HOST: &str = "cachefly.cachefly.net";
const TARGET_FILES: [&str; 3] = ["10mb.test", "50mb.test", "100mb.test"];
const DEFAULT_TARGET: &str = "http://cachefly.cachefly.net/10mb.test";
const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

/// Maps the configured address onto a Cachefly test file, defaulting to the 10 MB one.
fn target_url(url: &str) -> std::string::String {
    let trimmed = url.trim();
    let authority = trimmed
        .strip_prefix("http://")
        .or_else(|| trimmed.strip_prefix("https://"))
        .unwrap_or("");
    let (host, path) = authority.split_once('/').unwrap_or((authority, ""));

    if host.eq_ignore_ascii_case(CACHEFLY_HOST) && TARGET_FILES.contains(&path) {
        format!("http://{host}/{path}")
    } else {
        DEFAULT_TARGET.to_string()
    }
}

/// Probes serialize: each one temporarily owns the core's routing.
static PROBING: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(|| tokio::sync::Mutex::new(()));

/// Set by a stop press: the probe in flight gives up at its next chunk instead of spending
/// the rest of the window on a sample nobody will read.
static ABORTED: AtomicBool = AtomicBool::new(false);

/// Aborts the probe in flight, if any; a later probe clears it before starting.
pub fn abort_traffic() {
    ABORTED.store(true, Ordering::SeqCst);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum TrafficVerdict {
    Alive,
    Blocked,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct TrafficProbe {
    pub verdict: TrafficVerdict,
    pub bytes: u64,
    pub elapsed_ms: u64,
    /// Sampled rate and sample size as printed: rounded to hundredths so the tooltip numbers
    /// and the rate verdict are the same values a reader can recompute.
    pub mbps: f64,
    pub mb: f64,
    pub seconds: f64,
    pub detail: Option<std::string::String>,
    /// The reference resource also answers through the operating system route, without the
    /// core: another client's tun or system proxy, or a network that does not block it. The
    /// numbers below then are not attributable to the tested node alone.
    pub direct_route: bool,
}

impl TrafficProbe {
    pub fn blocked(detail: std::string::String) -> Self {
        Self {
            verdict: TrafficVerdict::Blocked,
            bytes: 0,
            elapsed_ms: 0,
            mbps: 0.0,
            mb: 0.0,
            seconds: 0.0,
            detail: Some(detail),
            direct_route: false,
        }
    }
}

/// What the operating system route reaches without the core, cached because every node of a
/// batch shares one environment.
static BASELINE: LazyLock<tokio::sync::Mutex<Option<(Instant, bool)>>> =
    LazyLock::new(|| tokio::sync::Mutex::new(None));
const BASELINE_TTL: Duration = Duration::from_secs(120);
const BASELINE_WINDOW: Duration = Duration::from_secs(3);
const BASELINE_MAX_BYTES: usize = 64 * 1024;

/// Pulls a slice of the reference with no proxy at all: whatever the OS route offers.
async fn direct_slice(url: &str) -> Result<usize> {
    let client = Client::builder()
        .use_rustls_tls()
        .http1_only()
        .connect_timeout(BASELINE_WINDOW)
        .timeout(BASELINE_WINDOW)
        .user_agent(USER_AGENT)
        .build()
        .context("failed to build the baseline client")?;

    let mut response = client
        .get(url)
        .header("accept-encoding", "identity")
        .send()
        .await
        .context("direct request failed")?;
    if !response.status().is_success() {
        anyhow::bail!("direct request answered HTTP {}", response.status());
    }

    let mut got = 0usize;
    while got < BASELINE_MAX_BYTES {
        match response.chunk().await {
            Ok(Some(chunk)) => got += chunk.len(),
            // A route that cannot carry the reference answers and then stops, or hits the timeout.
            Ok(None) | Err(_) => break,
        }
    }
    Ok(got)
}

async fn direct_reaches_reference(url: &str) -> bool {
    {
        let cached = BASELINE.lock().await;
        if let Some((at, reached)) = *cached
            && at.elapsed() < BASELINE_TTL
        {
            return reached;
        }
    }

    let reached = direct_slice(url).await.map(|got| got > 0).unwrap_or(false);

    *BASELINE.lock().await = Some((Instant::now(), reached));
    reached
}

/// The core routing a probe applied and has to undo.
struct Routing {
    /// Mode to patch back; `None` when the core already ran global.
    mode: Option<std::string::String>,
    /// `GLOBAL` had to be pointed at the tested group; `None` when it already was.
    global_group: Option<std::string::String>,
    previous_global: Option<std::string::String>,
    group: std::string::String,
    node: std::string::String,
    previous_node: Option<std::string::String>,
    /// A group that picks its own node is released rather than re-pinned.
    unpin: bool,
}

impl Routing {
    /// Routes new connections through `node`, which lives in `group`.
    ///
    /// Rule mode would send the reference URL through whatever group its rules match, so the
    /// probe runs in global mode with `GLOBAL` pointing at the tested group.
    async fn pin(group: &str, node: &str) -> Result<Self> {
        let mihomo = handle::Handle::mihomo();
        let saved_mode: Option<std::string::String> = Config::clash().await.data_arc().get_mode().map(Into::into);
        let group_state = mihomo.get_group_by_name(group).await?;
        let global_state = mihomo.get_proxy_by_name("GLOBAL").await?;

        let routing = Self {
            mode: saved_mode.filter(|mode| mode != "global"),
            global_group: (group != "GLOBAL" && global_state.now.as_deref() != Some(group)).then(|| group.to_owned()),
            previous_global: global_state.now.map(Into::into),
            group: group.to_owned(),
            node: node.to_owned(),
            previous_node: group_state.now.map(Into::into),
            // The built-in GLOBAL selector is unfixed by DELETE, which drops the
            // selection instead of putting it back, so it is only ever re-selected.
            unpin: group != "GLOBAL" && group_state.fixed.is_none(),
        };

        if let Err(err) = routing.apply().await {
            routing.restore().await;
            return Err(err);
        }
        Ok(routing)
    }

    async fn apply(&self) -> Result<()> {
        let mihomo = handle::Handle::mihomo();
        if self.mode.is_some() {
            mihomo
                .patch_base_config(&serde_json::json!({ "mode": "global" }))
                .await
                .context("failed to switch the core to global mode")?;
        }
        if let Some(group) = self.global_group.as_deref() {
            mihomo
                .select_node_for_group("GLOBAL", group)
                .await
                .context("failed to route GLOBAL through the tested group")?;
        }
        mihomo
            .select_node_for_group(&self.group, &self.node)
            .await
            .context("failed to pin the tested node")?;
        Ok(())
    }

    async fn restore(&self) {
        let mihomo = handle::Handle::mihomo();

        if self.unpin {
            if let Err(err) = mihomo.unfixed_proxy(&self.group).await {
                logging!(warn, Type::Core, "failed to release the pin on {}: {err:#}", self.group);
            }
        } else if let Some(previous) = self.previous_node.as_deref() {
            if let Err(err) = mihomo.select_node_for_group(&self.group, previous).await {
                logging!(
                    warn,
                    Type::Core,
                    "failed to restore {} to {previous}: {err:#}",
                    self.group
                );
            }
        }

        // Whatever the probe put in GLOBAL gets put back, including when it pointed
        // GLOBAL at a node of the tested group instead of at the group itself.
        if let Some(previous) = self.previous_global.as_deref()
            && let Err(err) = mihomo.select_node_for_group("GLOBAL", previous).await
        {
            logging!(warn, Type::Core, "failed to restore GLOBAL to {previous}: {err:#}");
        }

        if let Some(mode) = self.mode.as_deref() {
            if let Err(err) = mihomo.patch_base_config(&serde_json::json!({ "mode": mode })).await {
                logging!(warn, Type::Core, "failed to restore clash mode {mode}: {err:#}");
            }
        }

        announce(Refresh::Clash);
    }
}

/// Downloads the reference URL through `node` and reports what arrived.
pub async fn test_traffic(
    group: std::string::String,
    node: std::string::String,
    url: std::string::String,
) -> Result<TrafficProbe> {
    let _guard = PROBING.lock().await;
    ABORTED.store(false, Ordering::SeqCst);

    let target = target_url(url.as_str());
    let direct_route = direct_reaches_reference(target.as_str()).await;
    let routing = Routing::pin(group.as_str(), node.as_str()).await?;
    let probe = measure(target.as_str()).await;
    routing.restore().await;

    if ABORTED.load(Ordering::SeqCst) {
        return Err(anyhow::anyhow!("probe stopped"));
    }

    let mut probe = probe?;
    probe.direct_route = direct_route;
    Ok(probe)
}

async fn measure(url: &str) -> Result<TrafficProbe> {
    let port = MixedPort::effective().await;
    let client = Client::builder()
        .use_rustls_tls()
        .http1_only()
        .proxy(Proxy::all(format!("http://127.0.0.1:{port}")).context("invalid mixed port")?)
        .connect_timeout(Duration::from_secs(5))
        .user_agent(USER_AGENT)
        .build()
        .context("failed to build the probe client")?;

    let start = Instant::now();
    let mut total: u64 = 0;
    let mut detail: Option<std::string::String> = None;

    let response = match client
        .get(url)
        .timeout(WINDOW)
        .header("accept-encoding", "identity")
        .send()
        .await
    {
        Ok(response) => Some(response),
        Err(err) => {
            detail = Some(err.to_string());
            None
        }
    };

    if let Some(mut response) = response {
        let status = response.status();
        if status != StatusCode::OK && status != StatusCode::PARTIAL_CONTENT {
            detail = Some(format!("HTTP {status}"));
        }

        while detail.is_none() {
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    total += chunk.len() as u64;
                    if total >= MAX_BYTES || start.elapsed() >= WINDOW || ABORTED.load(Ordering::SeqCst) {
                        break;
                    }
                }
                // The file ended: the sample is the whole reference.
                Ok(None) => break,
                Err(err) => detail = Some(err.to_string()),
            }
        }

        if total == 0 && detail.is_none() {
            detail = Some(format!("HTTP {status} without body"));
        }
    }

    let elapsed_ms = start.elapsed().as_millis() as u64;
    let mbps = if total == 0 || elapsed_ms == 0 {
        0.0
    } else {
        (total as f64) * 8.0 / (elapsed_ms as f64) * 0.001
    };
    let verdict = if total == 0 {
        TrafficVerdict::Blocked
    } else {
        TrafficVerdict::Alive
    };

    Ok(TrafficProbe {
        verdict,
        bytes: total,
        elapsed_ms,
        mbps: hundredths(mbps),
        mb: hundredths(total as f64 / 1e6),
        seconds: hundredths(elapsed_ms as f64 / 1000.0),
        detail,
        // `test_traffic` overwrites this with the route the reference answers outside the core.
        direct_route: false,
    })
}

/// Two-decimal rounding for the numbers a reader recomputes from the sample.
fn hundredths(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}
