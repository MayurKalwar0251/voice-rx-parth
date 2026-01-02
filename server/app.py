import os
from flask import Flask
from flask_socketio import SocketIO, emit
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()
gemini_api_key = os.getenv("GEMINI_API_KEY")

app = Flask(__name__)
# 20MB buffer is plenty for ~15 mins of high-quality audio
socketio = SocketIO(app, cors_allowed_origins="*", max_http_buffer_size=20000000)

client = genai.Client(api_key=gemini_api_key)
MODEL_ID = "gemini-2.0-flash"

# Session storage to keep track of audio and the current state of the notes
session_storage = {
    "audio_buffer": bytearray(),
    "current_markdown": ""
}

SYSTEM_PROMPT = """You are a professional medical scribe.
Your task is to transcribe audio and maintain a structured medical report in Markdown.

REQUIRED SECTIONS:
# Patient History
- Social, Family, Medical
# Medications
| Medication | Dosage/MG | Schedule (M-A-N) | Instructions |
|:---|:---|:---|:---|
# Procedure
# Investigations
# Followup

INSTRUCTIONS:
1. You will receive the full audio recorded so far.
2. You will also see the 'PREVIOUS DRAFT' of the notes.
3. Update the PREVIOUS DRAFT with new information from the audio.
4. If a medication is mentioned, add it to the table or update existing rows.
5. Maintain the table format strictly.
6. Return ONLY the updated Markdown."""

@socketio.on('audio_chunk')
def handle_chunk(chunk_data):
    try:
        # 1. Accumulate audio
        session_storage["audio_buffer"].extend(chunk_data)
        
        # 2. Prepare the prompt with the existing draft for continuity
        user_message = f"PREVIOUS DRAFT:\n{session_storage['current_markdown']}\n\nUpdate these notes based on the full audio provided."

        # 3. Stream the generation
        response_stream = client.models.generate_content_stream(
            model=MODEL_ID,
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_PROMPT,
                temperature=0.2, # Lower temperature for consistent medical formatting
            ),
            contents=[
                types.Part.from_bytes(
                    data=bytes(session_storage["audio_buffer"]), 
                    mime_type="audio/webm"
                ),
                user_message
            ]
        )
        
        full_text_this_iteration = ""
        
        # 4. Emit tokens for real-time typewriter effect on frontend
        for chunk in response_stream:
            if chunk.text:
                full_text_this_iteration += chunk.text
                # Signal the frontend that a stream is happening
                emit('notes_stream', {'delta': chunk.text})
        
        # 5. Sync the final state for this chunk
        session_storage["current_markdown"] = full_text_this_iteration
        emit('notes_update', {'markdown': full_text_this_iteration})
                
    except Exception as e:
        print(f"Error: {e}")
        emit('error', {'message': "An error occurred during processing. Please try again."})

@socketio.on('clear_session')
def clear_session():
    session_storage["audio_buffer"] = bytearray()
    session_storage["current_markdown"] = ""
    emit('status', {'message': 'Session cleared'})
    emit('notes_update', {'markdown': ''})

if __name__ == '__main__':
    socketio.run(app, port=5000, debug=True)