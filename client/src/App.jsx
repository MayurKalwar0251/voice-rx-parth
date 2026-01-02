import React, { useState, useEffect, useRef } from "react";
import io from "socket.io-client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import AudioVisualizer from "./components/AudioVisualiser";

const socket = io("http://localhost:5000");

export default function App() {
  const [markdown, setMarkdown] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [status, setStatus] = useState("Idle"); // Idle, Recording, Processing
  const mediaRecorderRef = useRef(null);
  const [audioStream, setAudioStream] = useState(null);

  useEffect(() => {
    // We change the listener to append rather than replace
    socket.on("notes_stream", (data) => {
      // If your backend sends a full re-generation,
      // you might want to handle this differently.
      // For now, let's assume we are appending the delta:
      setMarkdown((prev) => prev + data.delta);
    });

    // To ensure accuracy after each 4s chunk is fully processed
    socket.on("notes_update", (data) => {
      setMarkdown(data.markdown);
    });

    return () => {
      socket.off("notes_stream");
      socket.off("notes_update");
    };
  }, []);

  // --- CORE CHUNKING LOGIC (Live) ---
  const startLiveScribe = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Increase the audio bits per second for better medical term recognition
      setAudioStream(stream);
      const options = {
        mimeType: "audio/webm;codecs=opus",
        audioBitsPerSecond: 128000, // 128kbps is near-CD quality
      };
      mediaRecorderRef.current = new MediaRecorder(stream, options);

      mediaRecorderRef.current.ondataavailable = (event) => {
        if (event.data.size > 0) {
          socket.emit("audio_chunk", event.data); // This is your core chunking
        }
      };

      mediaRecorderRef.current.start(4000); // 4-second chunks
      setIsRecording(true);
      setStatus("Recording");
    } catch (err) {
      console.error("Microphone access denied", err);
    }
  };

  const stopLiveScribe = () => {
    mediaRecorderRef.current?.stop();
    setIsRecording(false);
    setAudioStream(null);
    setStatus("Idle");
  };

  // --- FILE UPLOAD LOGIC ---
  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setStatus("Processing");
    const reader = new FileReader();
    reader.onload = () => {
      socket.emit("full_audio_file", {
        buffer: reader.result,
        mimeType: file.type,
      });
    };
    reader.readAsArrayBuffer(file);
  };

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <header className="flex justify-between items-center border-b pb-4">
        <h1 className="text-2xl font-bold text-gray-800">AI Medical Scribe</h1>
        <span
          className={`px-3 py-1 rounded-full text-sm ${
            isRecording
              ? "bg-red-100 text-red-600 animate-pulse"
              : "bg-gray-100"
          }`}
        >
          {status}
        </span>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <AudioVisualizer stream={audioStream} isRecording={isRecording} />
        {/* Live Stream Card */}
        <div className="p-4 border rounded-xl shadow-sm bg-white">
          <h3 className="font-medium mb-3">Live Streaming</h3>
          <button
            onClick={isRecording ? stopLiveScribe : startLiveScribe}
            className={`w-full py-2 rounded-lg font-semibold text-white transition ${
              isRecording ? "bg-red-500" : "bg-blue-600"
            }`}
          >
            {isRecording ? "Stop Recording" : "Start Recording (4s chunks)"}
          </button>
        </div>

        {/* Upload Card */}
        <div className="p-4 border rounded-xl shadow-sm bg-white">
          <h3 className="font-medium mb-3">Static Upload</h3>
          <input
            type="file"
            accept="audio/*"
            onChange={handleFileUpload}
            className="text-sm w-full"
          />
        </div>
      </div>

      <div className="bg-slate-50 border rounded-xl p-6 min-h-[500px] prose prose-blue max-w-none">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>
          {markdown || "Your notes will appear here..."}
        </ReactMarkdown>
      </div>
    </div>
  );
}
