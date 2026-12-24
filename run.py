#!/usr/bin/env python3
"""Run the mrepo development server."""

import argparse

from backend.app import create_app

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Run mrepo development server')
    parser.add_argument('-p', '--port', type=int, default=8080, help='Port to listen on (default: 8080)')
    parser.add_argument('--host', help='Host to bind to (default: 0.0.0.0, with --debug 127.0.0.1)')
    # Whoever reaches the debugger can run code on this computer
    parser.add_argument('--debug', action='store_true', help='Debugger, and restart when a file changes')
    parser.add_argument('--no-debug', action='store_true', help=argparse.SUPPRESS)  # the default now
    args = parser.parse_args()

    app = create_app()
    app.run(debug=args.debug, host=args.host or ('127.0.0.1' if args.debug else '0.0.0.0'), port=args.port)
