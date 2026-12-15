use super::Sender;
use std::collections::{HashMap, VecDeque};

const HIGH: usize = 128 * 1024;
const LOW: usize = 32 * 1024;

#[derive(Default)]
struct Stream {
    applied: u64,
    pending: VecDeque<usize>,
    held: bool,
    snapshot: bool,
}

// A socket shares the byte budget. Sequence numbers are local to each
// Terminal, since xterm instances can finish applying frames out of order.
#[derive(Default)]
pub struct Flow {
    streams: HashMap<String, Stream>,
    bytes: usize,
    paused: bool,
    deferred: VecDeque<(String, String, bool)>,
}

impl Flow {
    pub fn next(&self, id: &str) -> u64 {
        self.streams
            .get(id)
            .map_or(1, |s| s.applied + s.pending.len() as u64 + 1)
    }

    // ClientCore waits for an acknowledgment before reading another frame
    // from this stream. Keep at most that frame here when another Terminal
    // owns the budget, and deliver a snapshot alone until xterm applies it.
    pub fn queue(&mut self, id: &str, message: String, snapshot: bool, tx: &Sender) -> Vec<String> {
        self.deferred.push_back((id.to_owned(), message, snapshot));
        self.flush(tx)
    }

    pub fn flush(&mut self, tx: &Sender) -> Vec<String> {
        let mut ready = Vec::new();
        while !self.paused && !self.streams.values().any(|s| s.snapshot) {
            let Some((_, _, snapshot)) = self.deferred.front() else {
                break;
            };
            if *snapshot && self.bytes != 0 {
                break;
            }
            let (id, frame, snapshot) = self.deferred.pop_front().unwrap();
            let bytes = frame.len();
            if tx.send(frame).is_err() {
                break;
            }
            if self.sent(&id, bytes, snapshot) {
                ready.push(id);
            }
        }
        ready
    }

    fn sent(&mut self, id: &str, bytes: usize, snapshot: bool) -> bool {
        let stream = self.streams.entry(id.to_owned()).or_default();
        stream.pending.push_back(bytes);
        self.bytes += bytes;
        self.paused |= self.bytes >= HIGH;
        stream.snapshot = snapshot;
        stream.held = self.paused || snapshot;
        !stream.held
    }

    pub fn applied(&mut self, id: &str, sequence: Option<u64>) -> Vec<String> {
        let Some(stream) = self.streams.get_mut(id) else {
            return Vec::new();
        };
        let sequence = sequence.unwrap_or(stream.applied + 1);
        if sequence <= stream.applied || sequence > stream.applied + stream.pending.len() as u64 {
            return Vec::new();
        }
        for _ in stream.applied..sequence {
            self.bytes -= stream.pending.pop_front().unwrap();
        }
        stream.applied = sequence;
        if stream.pending.is_empty() {
            stream.snapshot = false;
        }
        self.resume()
    }

    pub fn detach(&mut self, id: &str) -> Vec<String> {
        self.deferred.retain(|(stream, _, _)| stream != id);
        if let Some(stream) = self.streams.remove(id) {
            self.bytes -= stream.pending.iter().sum::<usize>();
        }
        self.resume()
    }

    fn resume(&mut self) -> Vec<String> {
        if self.bytes <= LOW {
            self.paused = false;
        }
        if self.paused {
            return Vec::new();
        }
        self.streams
            .iter_mut()
            .filter_map(|(id, stream)| {
                if stream.snapshot || !stream.held {
                    return None;
                }
                stream.held = false;
                Some(id.clone())
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slow_terminal_pauses_then_resumes_after_cumulative_browser_confirmation() {
        let mut flow = Flow::default();
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        assert_eq!(
            flow.queue("shell", "x".repeat(64 * 1024), false, &tx),
            ["shell"]
        );
        assert_eq!(
            flow.queue("shell", "x".repeat(48 * 1024), false, &tx),
            ["shell"]
        );
        let sequence = flow.next("shell");
        assert!(
            flow.queue("shell", "x".repeat(16 * 1024), false, &tx)
                .is_empty()
        );
        assert!(flow.applied("shell", Some(1)).is_empty());
        assert_eq!(flow.applied("shell", Some(sequence)), ["shell"]);
        assert!(
            flow.queue("shell", "snapshot".to_owned(), true, &tx)
                .is_empty()
        );
        assert_eq!(flow.applied("shell", None), ["shell"]);
    }
}
