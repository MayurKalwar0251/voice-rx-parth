import React, { useState, useEffect, useRef } from "react";
import io from "socket.io-client";
import AudioVisualizer from "./components/AudioVisualiser";

const socket = io("http://localhost:5000");

export default function App() {
  const [transcript, setTranscript] = useState("");
  const [rxData, setRxData] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [status, setStatus] = useState("Idle"); // Idle, Recording, Processing
  const mediaRecorderRef = useRef(null);
  const [audioStream, setAudioStream] = useState(null);

  useEffect(() => {
    // Listen for transcript updates
    socket.on("transcript_update", (data) => {
      setTranscript(data.transcript);
    });

    // Listen for RX data updates
    socket.on("rx_update", (data) => {
      setRxData(data.rx_data);
    });

    // Listen for errors
    socket.on("error", (data) => {
      console.error("Server error:", data.message);
      setStatus("Error");
    });

    return () => {
      socket.off("transcript_update");
      socket.off("rx_update");
      socket.off("error");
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
    socket.emit("clear_session");
    setTranscript("");
    setRxData(null);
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

      {/* Transcript Section */}
      <div className="bg-blue-50 border rounded-xl p-6 min-h-[200px]">
        <h2 className="text-lg font-semibold mb-4">Live Transcript</h2>
        <div className="text-gray-700 whitespace-pre-wrap">
          {transcript || "Transcript will appear here..."}
        </div>
      </div>

      {/* RX Data Section */}
      <div className="bg-green-50 border rounded-xl p-6 min-h-[400px]">
        <h2 className="text-lg font-semibold mb-4">Generated RX Data</h2>
        <div className="text-sm">
          {rxData ? (
            <div className="space-y-4">
              {/* Patient Info */}
              {rxData.rx_json?.meta && (
                <div className="bg-white p-4 rounded-lg shadow-sm">
                  <h3 className="font-semibold text-gray-800 mb-2">
                    Patient Information
                  </h3>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <span className="font-medium">Name:</span>{" "}
                      {rxData.rx_json.meta.patientName || "N/A"}
                    </div>
                    <div>
                      <span className="font-medium">Age:</span>{" "}
                      {rxData.rx_json.meta.age || "N/A"}
                    </div>
                    <div>
                      <span className="font-medium">Gender:</span>{" "}
                      {rxData.rx_json.meta.gender || "N/A"}
                    </div>
                    <div>
                      <span className="font-medium">Weight:</span>{" "}
                      {rxData.rx_json.meta.weight || "N/A"}
                    </div>
                  </div>
                  <div className="mt-2">
                    <span className="font-medium">Reason:</span>{" "}
                    {rxData.rx_json.meta.reasonForVisit || "N/A"}
                  </div>
                </div>
              )}

              {/* Diagnosis */}
              {rxData.rx_json?.diagnosis && (
                <div className="bg-white p-4 rounded-lg shadow-sm">
                  <h3 className="font-semibold text-gray-800 mb-2">
                    Diagnosis
                  </h3>
                  <p className="text-sm">{rxData.rx_json.diagnosis}</p>
                </div>
              )}

              {/* Medications */}
              {rxData.rx_json?.plan?.medications &&
                rxData.rx_json.plan.medications.length > 0 && (
                  <div className="bg-white p-4 rounded-lg shadow-sm">
                    <h3 className="font-semibold text-gray-800 mb-2">
                      Medications
                    </h3>
                    <div className="space-y-2">
                      {rxData.rx_json.plan.medications.map((med, index) => (
                        <div
                          key={index}
                          className="border-l-4 border-blue-500 pl-3 text-sm"
                        >
                          <div className="font-medium">{med.name}</div>
                          <div className="text-gray-600">
                            {med.dose} - {med.frequency} - {med.duration}
                          </div>
                          {med.instructions && (
                            <div className="text-gray-500 text-xs">
                              {med.instructions}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Raw JSON (for debugging) */}
              <details className="bg-white p-4 rounded-lg shadow-sm">
                <summary className="font-semibold text-gray-800 cursor-pointer">
                  Raw JSON Data
                </summary>
                <pre className="mt-2 text-xs bg-gray-100 p-2 rounded overflow-auto max-h-60">
                  {JSON.stringify(rxData, null, 2)}
                </pre>
              </details>
            </div>
          ) : (
            <p className="text-gray-500">RX data will appear here...</p>
          )}
        </div>
      </div>
    </div>
  );
}
