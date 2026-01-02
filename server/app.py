import os
from flask import Flask
from flask_socketio import SocketIO, emit
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)
socketio = SocketIO(app, cors_allowed_origins="*")

# Configuration
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
MODEL_ID = "gemini-2.0-flash"

SYSTEM_PROMPT = """
You are a professional medical scribe. Transcribe the audio and organize into these sections:

# Patient History
- Social, Family, Medical

# Medications
Represent medications in a Markdown table with exactly these columns:
| Medication | Dosage/MG | Schedule (M-A-N) | Instructions |
|:---|:---|:---|:---|
Example Schedule format: 1-0-1, 0-0-1, SOS.
If a detail is missing, leave the cell blank or use 'N/A'.

# Procedure
# Investigations
# Followup

Return ONLY Markdown. As you receive more audio, update the table rows.
"""
# Persistent chat session for live streaming
live_chat = client.chats.create(
    model=MODEL_ID,
    config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT)
)

@socketio.on('audio_chunk')
def handle_chunk(chunk_data):
    try:
        # Use stream=True to get an iterable response
        response_stream = live_chat.send_message_stream(
            message=[
                types.Part.from_bytes(data=chunk_data, mime_type="audio/webm"),
                "Update the medical notes. If there's new information, append it or update the table."
            ]
        )
        
        # This sends words as they are generated
        for chunk in response_stream:
            if chunk.text:
                emit('notes_stream', {'delta': chunk.text})
                
        # Optional: Send a 'done' signal if needed
        emit('stream_finished', {})
    except Exception as e:
        print(f"Streaming error: {e}")

@socketio.on('full_audio_file')
def handle_full_file(file_data):
    """
    Handles a full file upload. 
    It doesn't use the live_chat session to avoid mixing data.
    """
    try:
        response = client.models.generate_content(
            model=MODEL_ID,
            config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT),
            contents=[
                types.Part.from_bytes(data=file_data['buffer'], mime_type=file_data['mimeType']),
                "Summarize this complete recording into medical notes."
            ]
        )
        emit('notes_update', {'markdown': response.text})
    except Exception as e:
        print(f"Error in file processing: {e}")

if __name__ == '__main__':
    socketio.run(app, debug=True, port=5000)