import os
import json
from flask import Flask
from flask_socketio import SocketIO, emit
from google import genai
from google.genai import types
from dotenv import load_dotenv
from datafile import CLINICAL_PROMPT_TEMPLATE, EMPTY_RX_JSON

load_dotenv()
gemini_api_key = os.getenv("GEMINI_API_KEY")

app = Flask(__name__)
# 20MB buffer is plenty for ~15 mins of high-quality audio
socketio = SocketIO(app, cors_allowed_origins="*", max_http_buffer_size=20000000)

client = genai.Client(api_key=gemini_api_key)
MODEL_ID = "gemini-2.0-flash"

# Session storage to keep track of audio and the current state of the RX
session_storage = {
    "audio_buffer": bytearray(),
    "current_rx_json": EMPTY_RX_JSON.copy(),
    "full_transcript": ""
}

TRANSCRIPTION_PROMPT = """You are a professional medical transcription assistant.
Your task is to transcribe audio into accurate text.

INSTRUCTIONS:
1. Convert the audio to clean, accurate text
2. Preserve medical terminology accurately
3. Handle both English and Hindi if present
4. Return ONLY the transcribed text, no additional formatting
5. If audio is unclear, transcribe what you can understand"""

@socketio.on('audio_chunk')
def handle_chunk(chunk_data):
    try:
        # 1. Accumulate audio
        session_storage["audio_buffer"].extend(chunk_data)
        
        # 2. STEP 1: Generate transcript from audio
        transcript_response = client.models.generate_content(
            model=MODEL_ID,
            config=types.GenerateContentConfig(
                system_instruction=TRANSCRIPTION_PROMPT,
                temperature=0.1,
            ),
            contents=[
                types.Part.from_bytes(
                    data=bytes(session_storage["audio_buffer"]), 
                    mime_type="audio/webm"
                ),
                "Transcribe this audio accurately."
            ]
        )
        
        current_transcript = transcript_response.text if transcript_response.text else ""
        session_storage["full_transcript"] = current_transcript
        
        # 3. STEP 2: Generate RX using transcript and previous RX
        patient_data = {"name": "", "age": "", "gender": "", "vitals": []}
        
        rx_prompt = CLINICAL_PROMPT_TEMPLATE.format(
            patient_data=json.dumps(patient_data),
            previous_rx_json=json.dumps(session_storage["current_rx_json"]),
            transcript_chunk=current_transcript
        )
        
        rx_response = client.models.generate_content(
            model=MODEL_ID,
            config=types.GenerateContentConfig(
                temperature=0.2,
            ),
            contents=[rx_prompt]
        )
        
        # 4. Parse and update RX JSON
        if rx_response.text:
            try:
                # Clean the response to get only JSON
                rx_text = rx_response.text.strip()
                if rx_text.startswith('```json'):
                    rx_text = rx_text[7:]
                if rx_text.endswith('```'):
                    rx_text = rx_text[:-3]
                
                rx_data = json.loads(rx_text)
                session_storage["current_rx_json"] = rx_data
                
                # 5. Emit updates to frontend
                emit('transcript_update', {'transcript': current_transcript})
                emit('rx_update', {'rx_data': rx_data})
                
            except json.JSONDecodeError as je:
                print(f"JSON Parse Error: {je}")
                emit('error', {'message': "Failed to parse RX data. Please try again."})
                
    except Exception as e:
        print(f"Error: {e}")
        emit('error', {'message': "An error occurred during processing. Please try again."})

@socketio.on('clear_session')
def clear_session():
    session_storage["audio_buffer"] = bytearray()
    session_storage["current_rx_json"] = EMPTY_RX_JSON.copy()
    session_storage["full_transcript"] = ""
    emit('status', {'message': 'Session cleared'})
    emit('transcript_update', {'transcript': ''})
    emit('rx_update', {'rx_data': EMPTY_RX_JSON})

if __name__ == '__main__':
    socketio.run(app, port=5000, debug=True)