import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Button, Tooltip, Message } from '@arco-design/web-react';
import { Mic, MicOff } from 'lucide-react';
import { BASE } from '../../lib/api';

interface VoiceInputProps {
  disabled?: boolean;
  onResult: (text: string) => void;
}

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('token') || '';
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

export default function VoiceInput({ disabled, onResult }: VoiceInputProps) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [duration, setDuration] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const durationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // cleanup on unmount
  useEffect(() => {
    return () => {
      if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    };
  }, []);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  const transcribeAudio = useCallback(async (blob: Blob) => {
    setTranscribing(true);
    try {
      const base64 = await blobToWavBase64(blob);
      const res = await fetch(`${BASE}/api/agent-proxy/speech/transcribe`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ audio: base64, format: 'wav', sampleRate: 16000 }),
      });
      const json = await res.json();
      if (json?.data?.text) {
        onResult(json.data.text);
      } else if (json?.success === false) {
        Message.warning(json.message || '语音识别失败');
      } else {
        Message.info(json?.data?.hint || '未识别到语音内容，请确保麦克风正常并重新录音');
      }
    } catch (err: any) {
      Message.error('语音识别失败: ' + (err.message || '网络错误'));
    } finally {
      setTranscribing(false);
    }
  }, [onResult]);

  const startRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });

      chunksRef.current = [];
      setDuration(0);

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus' : 'audio/webm';

      const mr = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = mr;

      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };

      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (durationTimerRef.current) { clearInterval(durationTimerRef.current); durationTimerRef.current = null; }
        if (chunksRef.current.length === 0) { setRecording(false); return; }
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setRecording(false);
        await transcribeAudio(blob);
      };

      mr.start(250);
      setRecording(true);

      let sec = 0;
      durationTimerRef.current = setInterval(() => {
        sec++;
        setDuration(sec);
        if (sec >= 60) {
          Message.warning('最长录音 60 秒，已自动停止');
          stopRecording();
        }
      }, 1000);
    } catch (err: any) {
      if (err.name === 'NotAllowedError') Message.error('请允许浏览器使用麦克风');
      else if (err.name === 'NotFoundError') Message.error('未检测到麦克风设备');
      else Message.error('麦克风初始化失败: ' + err.message);
    }
  }, [stopRecording, transcribeAudio]);

  const handleToggle = useCallback(() => {
    if (transcribing) return;
    if (recording) stopRecording();
    else startRecording();
  }, [recording, transcribing, startRecording, stopRecording]);

  const tooltipText = transcribing ? '识别中...' : recording ? '点击停止录音' : '语音输入';

  return (
    <div className="voice-input-wrapper">
      <Tooltip content={tooltipText} position="top" mini>
        <Button
          type={recording ? 'primary' : 'secondary'}
          status={recording ? 'danger' : undefined}
          loading={transcribing}
          disabled={disabled}
          shape="circle"
          className={`voice-btn${recording ? ' voice-btn--recording' : ''}`}
          onClick={handleToggle}
          icon={recording ? <MicOff size={14} /> : (!transcribing ? <Mic size={14} /> : undefined)}
        />
      </Tooltip>
      {recording && (
        <span className="voice-recording-indicator">
          <span className="voice-recording-dot" />
          <span className="voice-recording-time">
            {Math.floor(duration / 60)}:{String(duration % 60).padStart(2, '0')}
          </span>
        </span>
      )}
    </div>
  );
}

// ─── Audio encoding helpers ───────────────────────────────────────

async function blobToWavBase64(blob: Blob): Promise<string> {
  const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
  const arrayBuffer = await blob.arrayBuffer();
  const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
  const pcm = audioBuffer.getChannelData(0);
  const wavBuffer = encodeWav(pcm, 16000);
  audioCtx.close();
  return btoa(new Uint8Array(wavBuffer).reduce((data, byte) => data + String.fromCharCode(byte), ''));
}

function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return buffer;
}
