use crate::native::NativeContext;
#[cfg(not(target_os = "android"))]
use crate::native::NativeState;
use serde::Serialize;
use tauri::State;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ForwardedPort {
    host_key: String,
    remote_port: u16,
    local_port: u16,
}

#[cfg(not(target_os = "android"))]
mod desktop {
    use super::*;
    use std::{
        collections::BTreeMap,
        io::ErrorKind,
        sync::{Arc, Weak},
    };
    use tokio::{
        io::AsyncWriteExt,
        net::{TcpListener, TcpStream},
        sync::oneshot,
        task::{JoinHandle, JoinSet},
    };

    struct Forward {
        port: ForwardedPort,
        stop: oneshot::Sender<()>,
        task: JoinHandle<()>,
    }

    #[derive(Default)]
    pub(crate) struct Forwards(BTreeMap<(String, u16), Forward>);

    async fn relay(socket: TcpStream, state: &NativeState, host_key: &str, port: u16) {
        let Some(peer) = state.core.connection_for_host(host_key).await else {
            return;
        };
        let Ok((mut send, mut recv)) = peer.open_bi().await else {
            return;
        };
        let request = serde_json::json!({ "kind": "port-forward", "port": port });
        let acknowledged = iori_client_core::write_frame(&mut send, request.to_string().as_bytes())
            .await
            .is_ok()
            && matches!(
                iori_client_core::read_frame(&mut recv).await,
                Ok(Some(json)) if serde_json::from_str::<serde_json::Value>(&json)
                    .is_ok_and(|value| value.get("ok").and_then(|ok| ok.as_bool()) == Some(true))
            );
        if acknowledged {
            let (mut reader, mut writer) = socket.into_split();
            let result = tokio::try_join!(
                async {
                    tokio::io::copy(&mut reader, &mut send).await?;
                    send.shutdown().await
                },
                async {
                    tokio::io::copy(&mut recv, &mut writer).await?;
                    writer.shutdown().await
                }
            );
            if result.is_ok() {
                return;
            }
        }
        let _ = send.reset(0_u32.into());
        let _ = recv.stop(0_u32.into());
    }

    async fn serve(
        listener: TcpListener,
        state: Weak<NativeState>,
        host_key: String,
        port: u16,
        mut stopped: oneshot::Receiver<()>,
    ) {
        let mut tasks = JoinSet::new();
        loop {
            tokio::select! {
                biased;
                _ = &mut stopped => break,
                _ = tasks.join_next(), if !tasks.is_empty() => {},
                accepted = listener.accept() => {
                    let Ok((socket, _)) = accepted else { break };
                    let Some(state) = state.upgrade() else { break };
                    let host_key = host_key.clone();
                    tasks.spawn(async move { relay(socket, &state, &host_key, port).await });
                }
            }
        }
        drop(listener);
        tasks.shutdown().await;
    }

    impl Forwards {
        pub(crate) async fn start(
            &mut self,
            state: &Arc<NativeState>,
            host_key: String,
            remote_port: u16,
        ) -> Result<ForwardedPort, String> {
            let key = (host_key.clone(), remote_port);
            if let Some(forward) = self.0.get(&key)
                && !forward.task.is_finished()
            {
                return Ok(forward.port.clone());
            }
            let listener = match TcpListener::bind(("127.0.0.1", remote_port)).await {
                Err(error)
                    if matches!(
                        error.kind(),
                        ErrorKind::AddrInUse | ErrorKind::PermissionDenied
                    ) =>
                {
                    TcpListener::bind(("127.0.0.1", 0)).await
                }
                result => result,
            }
            .map_err(|error| error.to_string())?;
            let port = ForwardedPort {
                host_key: host_key.clone(),
                remote_port,
                local_port: listener
                    .local_addr()
                    .map_err(|error| error.to_string())?
                    .port(),
            };
            let (stop, stopped) = oneshot::channel();
            let task = tokio::spawn(serve(
                listener,
                Arc::downgrade(state),
                host_key,
                remote_port,
                stopped,
            ));
            self.0.insert(
                key,
                Forward {
                    port: port.clone(),
                    stop,
                    task,
                },
            );
            Ok(port)
        }

        pub(crate) async fn stop(&mut self, host_key: String, remote_port: u16) {
            if let Some(forward) = self.0.remove(&(host_key, remote_port)) {
                let _ = forward.stop.send(());
                let _ = forward.task.await;
            }
        }

        pub(crate) async fn stop_host(&mut self, host_key: &str) {
            let ports: Vec<_> = self
                .0
                .keys()
                .filter(|(key, _)| key == host_key)
                .cloned()
                .collect();
            for (key, port) in ports {
                self.stop(key, port).await;
            }
        }

        pub(crate) fn list(&self) -> Vec<ForwardedPort> {
            self.0
                .values()
                .filter(|forward| !forward.task.is_finished())
                .map(|forward| forward.port.clone())
                .collect()
        }
    }
}

#[cfg(not(target_os = "android"))]
pub(crate) use desktop::Forwards;

#[tauri::command]
pub(crate) async fn native_port_forward_start(
    host_key: String,
    remote_port: u16,
    context: State<'_, std::sync::Arc<NativeContext>>,
) -> Result<ForwardedPort, String> {
    #[cfg(target_os = "android")]
    {
        let _ = (host_key, remote_port, context);
        Err("Port forwarding is not supported on Android.".into())
    }
    #[cfg(not(target_os = "android"))]
    {
        if remote_port == 0 {
            return Err("Port must be greater than zero.".into());
        }
        let state = context.native_state().await?;
        state
            .forwards
            .lock()
            .await
            .start(&state, host_key, remote_port)
            .await
    }
}

#[tauri::command]
pub(crate) async fn native_port_forward_stop(
    host_key: String,
    remote_port: u16,
    context: State<'_, std::sync::Arc<NativeContext>>,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    let _ = (host_key, remote_port, context);
    #[cfg(not(target_os = "android"))]
    context
        .native_state()
        .await?
        .forwards
        .lock()
        .await
        .stop(host_key, remote_port)
        .await;
    Ok(())
}

#[tauri::command]
pub(crate) async fn native_port_forward_list(
    context: State<'_, std::sync::Arc<NativeContext>>,
) -> Result<Vec<ForwardedPort>, String> {
    #[cfg(target_os = "android")]
    {
        let _ = context;
        Ok(Vec::new())
    }
    #[cfg(not(target_os = "android"))]
    Ok(context.native_state().await?.forwards.lock().await.list())
}
