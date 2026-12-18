import os
import logging
import functions_framework
from flask import jsonify
from dotenv import load_dotenv
from engagement_brain import EngagementBrain
from social_agent import SocialAgent

# Setup Logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Load .env.local from project root (2 dirs up) for local dev
env_path = os.path.join(os.path.dirname(__file__), '../../.env.local')
load_dotenv(env_path)

# Initialize Brain (lazy)
api_key = os.environ.get("GOOGLE_API_KEY")
if not api_key:
    logger.warning("GOOGLE_API_KEY not set. Brain will fail.")

brain: EngagementBrain | None = None
social: SocialAgent | None = None

def get_brain() -> EngagementBrain:
    global brain
    if brain is None:
        if not api_key:
            raise ValueError("GOOGLE_API_KEY is required but not configured")
        brain = EngagementBrain(api_key=api_key)
    return brain

def get_social() -> SocialAgent:
    global social
    if social is None:
        social = SocialAgent()
    return social


@functions_framework.http
def vector_agent(request):
    """
    Vector Agent Entrypoint (HTTP).

    Actions:
      analyze  — Analyze a list of posts for sentiment/trending topics
      engage   — Decide how to respond to a single post (no side-effects)
      run      — Paused for all callers during the moderation hold
      post_geo — Generate + publish a localized post for a restricted-access region
    """
    try:
        # ── API Key Auth ─────────────────────────────────────────────────────
        api_key = os.environ.get("VECTOR_API_KEY")
        if api_key:
            provided = request.headers.get("X-Vector-Key") or request.headers.get("Authorization", "").replace("Bearer ", "")
            if provided != api_key:
                return jsonify({"error": "Unauthorized"}), 401

        data = request.get_json(silent=True)
        if not data:
            return jsonify({"error": "Invalid JSON"}), 400

        action = data.get("action", "analyze")
        logger.info(f"🧠 Vector Agent Triggered: {action}")

        # ── ANALYZE ──────────────────────────────────────────────────────────
        if action == "analyze":
            posts = data.get("posts", [])
            if not posts:
                posts = ["AI is taking over the world!", "I love coding in Python.", "Genie is looking cool."]
            analysis = get_brain().analyze_social_economy(posts)
            return jsonify({"status": "success", "analysis": analysis}), 200

        # ── ENGAGE (decision only, no side-effects) ──────────────────────────
        elif action == "engage":
            post_text = data.get("post_text")
            author = data.get("author", "unknown")
            context = data.get("context", "")
            if not post_text:
                return jsonify({"error": "Missing post_text"}), 400
            decision = get_brain().decide_engagement(post_text, author, context)
            return jsonify({"status": "success", "decision": decision}), 200

        # A successful no-op prevents scheduler retries and never opens a session.
        elif action == "run":
            return jsonify({
                "status": "paused",
                "reason": "automated_engagement_disabled",
                "processed": 0,
                "results": [],
            }), 200

        # ── POST_GEO (generate + publish localized post for restricted regions) ─
        elif action == "post_geo":
            region = data.get("region")
            dry_run = data.get("dry_run", False)

            if not region:
                return jsonify({
                    "error": "Missing 'region'. Options: russia, iran, china, middle_east, north_africa, sub_saharan_africa, southeast_asia, latin_america"
                }), 400

            geo_post = get_brain().generate_geo_post(region)

            if not geo_post or not geo_post.get("text"):
                return jsonify({"error": f"Failed to generate post for region: {region}"}), 500

            post_text = geo_post["text"]
            cid = None

            if not dry_run:
                social_inst = get_social()
                cid = social_inst.post_thought(post_text)

            return jsonify({
                "status": "success",
                "region": region,
                "language": geo_post.get("language"),
                "text": post_text,
                "published": not dry_run,
                "cid": cid,
            }), 200

        else:
            return jsonify({"error": f"Unknown action: '{action}'. Valid: analyze, engage, run, post_geo"}), 400

    except Exception as e:
        logger.error(f"Vector Agent Error: {e}")
        return jsonify({"error": "An internal error occurred. Please try again."}), 500


if __name__ == "__main__":
    print("--- 🧠 Running Vector Agent (Local Test) ---")
    # Quick local test: generate a geo post for russia (dry run)
    b = EngagementBrain(api_key=os.environ.get("GOOGLE_API_KEY", ""))
    result = b.generate_geo_post("russia")
    print(result)
