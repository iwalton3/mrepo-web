"""
Advanced Search Query Parser for Music Player

Supports:
- Boolean operators, in capitals: AND, OR, NOT. +x is AND x, and -x, after a space, is NOT x. In small letters, or
  as "Artist - Title", they are words; tests/harness/query-cases.json has the forms
- Grouping with parentheses: (a OR b) AND c
- Field-specific queries: g:eq:Rock, a:mt:Beatles, a:Beatles (shorthand)
- Numeric comparisons: year:gte:1980, bpm:lt:120
- AI-powered search: ai:prompt, ai(subquery)
- All text comparisons are case-insensitive

Syntax:
    QUERY      := EXPR | EXPR 'OR' QUERY
    EXPR       := TERM | TERM 'AND' EXPR | TERM EXPR
    TERM       := 'NOT' ATOM | ATOM
    ATOM       := '(' QUERY ')' | AI_FUNC | FIELD ':' OP ':' VALUE | FIELD ':' VALUE | VALUE

Fields:
    c = category
    g = genre
    a = artist
    aa = album_artist
    l = album (aLbum)
    n = title (Name)
    t = tag (requires user context)
    in = playlist membership (e.g., in:Favorites)
    ai = AI text search (CLAP-based semantic search)
    p = path (file path)
    f = filename
    u = uuid
    year = release year (numeric)
    bpm = beats per minute (numeric)
    dur = duration in seconds (numeric)
    track = track number (numeric)
    disc = disc number (numeric)

Operators:
    eq = equals (exact match, case-insensitive)
    ne = not equals (case-insensitive)
    mt = matches (contains, case-insensitive) - DEFAULT when operator omitted
    nm = not matches
    gt, lt, gte, lte = numeric comparisons

AI Search:
    ai:prompt                         -> Semantic search using CLAP text embeddings
    ai(subquery)                      -> Find songs similar to subquery results

Examples:
    Beatles                           -> All fields contain "Beatles"
    a:Beatles                         -> Artist contains "Beatles" (shorthand for a:mt:Beatles)
    a:mt:Beatles                      -> Artist contains "Beatles"
    g:eq:Rock AND a:mt:Beatles        -> Rock genre AND artist contains Beatles
    g:eq:Jazz OR g:eq:Blues           -> Jazz OR Blues genre
    (g:eq:Rock OR g:eq:Metal) a:Iron  -> (Rock OR Metal) AND Iron in artist
    NOT c:eq:Classical                -> Not Classical category
    year:gte:1980 AND year:lte:1989   -> 1980s music
    a:eq:KOTOKO                       -> Artist equals "KOTOKO" (case-insensitive)
    in:Favorites                      -> Songs in playlists containing "Favorites"
    in:eq:Rock Anthems                -> Songs in "Rock Anthems" playlist (exact match)
    ai:upbeat electronic music        -> Semantic search for upbeat electronic
    c:j-pop AND ai:happy anime song   -> J-pop category with semantic filter
    ai(a:Beatles)                     -> Songs similar to Beatles tracks
"""

import re
import unicodedata
from itertools import groupby
from typing import List, Tuple, Dict, Any, Iterable, Iterator, Optional
from dataclasses import dataclass
from enum import Enum


class TokenType(Enum):
    AND = 'AND'
    OR = 'OR'
    NOT = 'NOT'
    LPAREN = '('
    RPAREN = ')'
    FIELD_OP_VALUE = 'FIELD_OP_VALUE'
    VALUE = 'VALUE'
    AI_FUNC = 'AI_FUNC'  # ai(subquery)
    EOF = 'EOF'


@dataclass
class Token:
    type: TokenType
    value: Any


class ASTNode:
    """Base class for AST nodes."""
    pass


@dataclass
class AndNode(ASTNode):
    left: ASTNode
    right: ASTNode


@dataclass
class OrNode(ASTNode):
    left: ASTNode
    right: ASTNode


@dataclass
class NotNode(ASTNode):
    child: ASTNode


@dataclass
class FieldCondition(ASTNode):
    field: str
    operator: str
    value: str


@dataclass
class TextSearch(ASTNode):
    value: str


@dataclass
class AITextSearch(ASTNode):
    """AI semantic search using text prompt (ai:prompt syntax)."""
    prompt: str


@dataclass
class AISubquerySearch(ASTNode):
    """AI similarity search based on subquery results (ai(subquery) syntax)."""
    subquery: ASTNode


# Field mapping
FIELD_MAP = {
    'c': 'category',
    'category': 'category',
    'g': 'genre',
    'genre': 'genre',
    'a': 'artist',
    'artist': 'artist',
    'l': 'album',
    'al': 'album',
    'album': 'album',
    'n': 'title',
    'title': 'title',
    't': 'tag',
    'tag': 'tag',
    'in': 'playlist',
    'playlist': 'playlist',
    'p': 'file',
    'path': 'file',
    'file': 'file',
    'f': 'filename',
    'filename': 'filename',
    'u': 'uuid',
    'uuid': 'uuid',
    'year': 'year',
    'bpm': 'bpm',
    'duration': 'duration_seconds',
    'dur': 'duration_seconds',
    # New fields
    'aa': 'album_artist',
    'albumartist': 'album_artist',
    'album_artist': 'album_artist',
    'track': 'track_number',
    'track_number': 'track_number',
    'disc': 'disc_number',
    'disc_number': 'disc_number',
}

# Operator mapping
OPERATOR_MAP = {
    'eq': '=',
    'ne': '!=',
    'mt': 'LIKE',
    'nm': 'NOT LIKE',
    'gt': '>',
    'lt': '<',
    'gte': '>=',
    'lte': '<=',
}

# Numeric fields
NUMERIC_FIELDS = {'year', 'bpm', 'duration_seconds', 'track_number', 'disc_number'}


class Lexer:
    """Tokenizer for search queries."""

    # Pattern for field:op:value OR field:value (op defaults to 'mt')
    FIELD_PATTERN = re.compile(
        r'([a-zA-Z_]+):(?:([a-zA-Z]+):)?("(?:[^"\\]|\\.)*"|[^\s()]+)'
    )

    # Pattern for ai:prompt - captures multi-word prompts until AND/OR/+/ -/)/end
    # Must be checked BEFORE general FIELD_PATTERN
    # Stops at: AND, OR, NOT keywords, +, " -" (space before dash), ), or end of string
    # Note: - requires preceding space to avoid matching "j-pop", "lo-fi", etc.
    AI_TEXT_PATTERN = re.compile(
        r'(?i:ai):("(?:[^"\\]|\\.)*"|.+?)(?=\s+(?:AND|OR|NOT)[\s(]|[+)]|\s-[^\s-]|$)'
    )

    KEYWORD = re.compile(r'(AND|OR|NOT)(?=[\s(])')
    MINUS = re.compile(r'(?<=\s)-(?=[^\s-])')

    # What stands between two tokens: a hyphen on its own too
    GAP = re.compile(r'(?:\s+(?:-+(?=\s|$))?)*')

    def __init__(self, text: str):
        self.text = text
        self.pos = 0
        self.length = len(text)

    def _skip_whitespace(self):
        self.pos = self.GAP.match(self.text, self.pos).end()

    def _read_quoted_string(self) -> str:
        """Read a quoted string, handling escapes."""
        assert self.text[self.pos] == '"'
        self.pos += 1
        result = []
        while self.pos < self.length:
            ch = self.text[self.pos]
            if ch == '\\' and self.pos + 1 < self.length:
                self.pos += 1
                result.append(self.text[self.pos])
            elif ch == '"':
                self.pos += 1
                return ''.join(result)
            else:
                result.append(ch)
            self.pos += 1
        return ''.join(result)

    def _read_word(self) -> str:
        """Read an unquoted word."""
        start = self.pos
        while self.pos < self.length:
            ch = self.text[self.pos]
            if ch.isspace() or ch in '()':
                break
            self.pos += 1
        return self.text[start:self.pos]

    def _read_balanced_parens(self) -> str:
        """Read content inside balanced parentheses, handling nesting."""
        assert self.text[self.pos] == '('
        self.pos += 1  # Skip opening paren
        depth = 1
        result = []
        while self.pos < self.length and depth > 0:
            ch = self.text[self.pos]
            if ch == '(':
                depth += 1
                result.append(ch)
            elif ch == ')':
                depth -= 1
                if depth > 0:
                    result.append(ch)
            elif ch == '"':
                # Read quoted string to avoid counting parens inside quotes
                result.append(ch)
                self.pos += 1
                while self.pos < self.length:
                    qch = self.text[self.pos]
                    result.append(qch)
                    if qch == '\\' and self.pos + 1 < self.length:
                        self.pos += 1
                        result.append(self.text[self.pos])
                    elif qch == '"':
                        break
                    self.pos += 1
            else:
                result.append(ch)
            self.pos += 1
        return ''.join(result)

    def next_token(self) -> Token:
        self._skip_whitespace()

        if self.pos >= self.length:
            return Token(TokenType.EOF, None)

        ch = self.text[self.pos]

        # Parentheses
        if ch == '(':
            self.pos += 1
            return Token(TokenType.LPAREN, '(')
        if ch == ')':
            self.pos += 1
            return Token(TokenType.RPAREN, ')')

        # Check for keywords
        remaining = self.text[self.pos:]

        keyword = self.KEYWORD.match(remaining)
        if keyword:
            self.pos += keyword.end()
            return Token(TokenType[keyword.group()], keyword.group())

        # + as shorthand for AND (useful for compound AI queries: ai:happy +ai:piano)
        if ch == '+':
            self.pos += 1
            return Token(TokenType.AND, '+')

        # - as shorthand for NOT (useful for compound AI queries: ai:dreamy -ai:electronic)
        # Require space before - to avoid matching "j-pop", "lo-fi", etc.
        if self.MINUS.match(self.text, self.pos):
            self.pos += 1
            return Token(TokenType.NOT, '-')

        # Check for ai(subquery) function syntax
        if remaining.lower().startswith('ai('):
            self.pos += 2  # Skip 'ai'
            subquery = self._read_balanced_parens()
            return Token(TokenType.AI_FUNC, subquery)

        # Check for ai:prompt - captures multi-word prompts until AND/OR/)/end
        ai_text_match = self.AI_TEXT_PATTERN.match(remaining)
        if ai_text_match:
            value = ai_text_match.group(1).strip()
            # Remove quotes if present
            if value.startswith('"') and value.endswith('"'):
                value = value[1:-1].replace('\\"', '"')
            self.pos += ai_text_match.end()
            return Token(TokenType.FIELD_OP_VALUE, ('ai', 'mt', value))

        # Check for field:op:value or field:value pattern
        match = self.FIELD_PATTERN.match(remaining)
        if match:
            field, op, value = match.groups()
            # Default operator to 'mt' (matches/contains) if not specified
            if op is None:
                op = 'mt'
            # Remove quotes if present
            if value.startswith('"') and value.endswith('"'):
                value = value[1:-1].replace('\\"', '"')
            self.pos += match.end()
            return Token(TokenType.FIELD_OP_VALUE, (field.lower(), op.lower(), value))

        # Quoted string as value
        if ch == '"':
            value = self._read_quoted_string()
            return Token(TokenType.VALUE, value)

        # Regular word as value
        word = self._read_word()
        if word:
            return Token(TokenType.VALUE, word)

        return Token(TokenType.EOF, None)


class Parser:
    """
    Recursive descent parser for search queries.

    Grammar:
        query   := or_expr
        or_expr := and_expr ('OR' and_expr)*
        and_expr := term (('AND' | implicit) term)*
        term    := 'NOT' atom | atom
        atom    := '(' query ')' | ai_func | ai_field | field_cond | text_search
        ai_func := 'ai(' subquery ')'
        ai_field := 'ai:' prompt
    """

    def __init__(self, lexer: Lexer):
        self.lexer = lexer
        self.current = self.lexer.next_token()

    def _advance(self):
        self.current = self.lexer.next_token()

    def _expect(self, token_type: TokenType):
        if self.current.type != token_type:
            raise ValueError(f"Expected {token_type}, got {self.current.type}")
        self._advance()

    def parse(self) -> ASTNode:
        if self.current.type == TokenType.EOF:
            return TextSearch('')
        return self._or_expr()

    def _or_expr(self) -> ASTNode:
        left = self._and_expr()

        while self.current.type == TokenType.OR:
            self._advance()
            right = self._and_expr()
            left = OrNode(left, right)

        return left

    def _and_expr(self) -> ASTNode:
        left = self._term()

        while self.current.type in (TokenType.AND, TokenType.NOT,
                                    TokenType.LPAREN, TokenType.FIELD_OP_VALUE,
                                    TokenType.VALUE, TokenType.AI_FUNC):
            if self.current.type == TokenType.AND:
                self._advance()

            if self.current.type in (TokenType.NOT, TokenType.LPAREN,
                                     TokenType.FIELD_OP_VALUE, TokenType.VALUE,
                                     TokenType.AI_FUNC):
                right = self._term()
                left = AndNode(left, right)
            else:
                break

        return left

    def _term(self) -> ASTNode:
        if self.current.type == TokenType.NOT:
            self._advance()
            child = self._atom()
            return NotNode(child)

        return self._atom()

    def _atom(self) -> ASTNode:
        if self.current.type == TokenType.LPAREN:
            self._advance()
            node = self._or_expr()
            self._expect(TokenType.RPAREN)
            return node

        if self.current.type == TokenType.AI_FUNC:
            # ai(subquery) - parse subquery and return AISubquerySearch
            subquery_str = self.current.value
            self._advance()
            subquery_ast = parse_query(subquery_str)
            return AISubquerySearch(subquery_ast)

        if self.current.type == TokenType.FIELD_OP_VALUE:
            field, op, value = self.current.value
            self._advance()
            # Handle ai:prompt as AITextSearch
            if field == 'ai':
                return AITextSearch(value)
            return FieldCondition(field, op, value)

        # "AND ONE": a keyword that joins nothing is a word
        if self.current.type == TokenType.VALUE or self.current.value in ('AND', 'OR'):
            value = self.current.value
            self._advance()
            return TextSearch(value)

        raise ValueError(f"Unexpected token: {self.current}")


def parse_query(query: str) -> ASTNode:
    """Parse a search query string into an AST."""
    query = query.strip()
    if not query:
        return TextSearch('')

    lexer = Lexer(query)
    parser = Parser(lexer)
    return parser.parse()


def build_sql(ast: ASTNode, user_id: Optional[str] = None) -> Tuple[str, List]:
    """
    Convert AST to SQL WHERE clause and parameters.

    Args:
        ast: The AST node to convert
        user_id: Optional user ID for tag queries

    Returns:
        Tuple of (where_clause, params)
    """
    if isinstance(ast, AndNode):
        left_sql, left_params = build_sql(ast.left, user_id)
        right_sql, right_params = build_sql(ast.right, user_id)
        return f"({left_sql} AND {right_sql})", left_params + right_params

    if isinstance(ast, OrNode):
        left_sql, left_params = build_sql(ast.left, user_id)
        right_sql, right_params = build_sql(ast.right, user_id)
        return f"({left_sql} OR {right_sql})", left_params + right_params

    if isinstance(ast, NotNode):
        child_sql, child_params = build_sql(ast.child, user_id)
        return f"({child_sql}) IS NOT TRUE", child_params  # NOT NULL is NULL: a song without a genre would never be in

    if isinstance(ast, FieldCondition):
        return _build_field_condition(ast, user_id)

    if isinstance(ast, TextSearch):
        return _build_text_search(ast)

    if isinstance(ast, AITextSearch):
        # AI text search can't be converted to SQL directly
        # Return a marker that always matches - AI filtering happens post-query
        return "1=1", []

    if isinstance(ast, AISubquerySearch):
        # AI subquery search - the subquery is used to find similar songs
        # Return a marker that always matches - AI filtering happens post-query
        return "1=1", []

    raise ValueError(f"Unknown AST node type: {type(ast)}")


def _build_field_condition(cond: FieldCondition,
                           user_id: Optional[str] = None) -> Tuple[str, List]:
    """Build SQL for a field condition."""
    # Map field name
    db_field = FIELD_MAP.get(cond.field)
    if not db_field:
        raise ValueError(f"Unknown field: {cond.field}")

    # Map operator
    sql_op = OPERATOR_MAP.get(cond.operator)
    if not sql_op:
        raise ValueError(f"Unknown operator: {cond.operator}")

    # Handle special cases
    if db_field == 'tag':
        # Tag requires a subquery
        if not user_id:
            return "1=0", []  # Tags require user context
        return (
            "uuid IN (SELECT song_uuid FROM song_tags st "
            "JOIN tags t ON st.tag_id = t.id "
            "WHERE t.name = ? AND st.user_id = ?)",
            [cond.value, user_id]
        )

    if db_field == 'playlist':
        # Playlist membership - search songs in playlists by name
        # Matches playlists owned by user OR public playlists
        if sql_op in ('LIKE', 'NOT LIKE'):
            name_condition = "p.name LIKE ? COLLATE NOCASE"
            name_value = f'%{cond.value}%'
        else:
            name_condition = "p.name = ? COLLATE NOCASE"
            name_value = cond.value

        if user_id:
            # User can see their own playlists and public playlists
            return (
                f"uuid IN (SELECT ps.song_uuid FROM playlist_songs ps "
                f"JOIN playlists p ON ps.playlist_id = p.id "
                f"WHERE {name_condition} AND (p.user_id = ? OR p.is_public = 1))",
                [name_value, user_id]
            )
        else:
            # No user context - only public playlists
            return (
                f"uuid IN (SELECT ps.song_uuid FROM playlist_songs ps "
                f"JOIN playlists p ON ps.playlist_id = p.id "
                f"WHERE {name_condition} AND p.is_public = 1)",
                [name_value]
            )

    if db_field == 'filename':
        # Extract filename from path
        if sql_op in ('LIKE', 'NOT LIKE'):
            value = f'%{cond.value}%'
        else:
            value = cond.value
        # Use SUBSTR to get filename
        return f"SUBSTR(file, LENGTH(file) - LENGTH(REPLACE(file, '/', '')) + 1) {sql_op} ? COLLATE NOCASE", [value]

    if sql_op in ('=', '!=') and cond.value == UNKNOWN_NAMES.get(db_field):
        return ('' if sql_op == '=' else 'NOT ') + _is_unknown(db_field), []

    # Handle LIKE operators - add wildcards (case-insensitive)
    if sql_op == 'LIKE':
        return f"{db_field} LIKE ? COLLATE NOCASE", [f'%{cond.value}%']
    if sql_op == 'NOT LIKE':
        return f"{db_field} NOT LIKE ? COLLATE NOCASE", [f'%{cond.value}%']

    # Handle numeric fields
    if db_field in NUMERIC_FIELDS:
        try:
            value = int(cond.value)
        except ValueError:
            try:
                value = float(cond.value)
            except ValueError:
                raise ValueError(f"Expected numeric value for {cond.field}, got: {cond.value}")
        return f"{db_field} {sql_op} ?", [value]
    else:
        value = cond.value

    # For string fields, use COLLATE NOCASE for case-insensitive equality/inequality
    if sql_op in ('=', '!='):
        return f"{db_field} {sql_op} ? COLLATE NOCASE", [value]

    return f"{db_field} {sql_op} ?", [value]


def _build_text_search(search: TextSearch) -> Tuple[str, List]:
    """Build SQL for a text search across all fields."""
    if not search.value:
        return "1=1", []

    # Search across multiple text fields (case-insensitive)
    fields = ['title', 'artist', 'album', 'category', 'genre']
    conditions = [f"{f} LIKE ? COLLATE NOCASE" for f in fields]
    params = [f'%{search.value}%'] * len(fields)

    return f"({' OR '.join(conditions)})", params


# Browse's groups of songs without an artist or album. A client sends these names back as filters.
UNKNOWN_NAMES = {'artist': '[Unknown Artist]', 'album': '[Unknown Album]'}
ALL_NAMES = {'category': '[All Categories]', 'genre': '[All Genres]', 'artist': '[All Artists]', 'album': '[All Albums]'}


def _is_unknown(field: str) -> str:
    return f"({field} IS NULL OR {field} = '')"


def filter_conditions(category=None, genre=None, artist=None, album=None) -> Tuple[List[str], List]:
    """The conditions and parameters for a set of Browse filters."""
    conditions, params = [], []
    for field, value in (('category', category), ('genre', genre), ('artist', artist), ('album', album)):
        if not value or value == ALL_NAMES[field]:
            continue
        if value == UNKNOWN_NAMES.get(field):
            conditions.append(_is_unknown(field))
        else:
            conditions.append(f"{field} = ?")
            params.append(value)
    return conditions, params


# "CD1", "Disc 2", "01 disc", and the end of "Album (Disc 1)"
_DISC = re.compile(r'(?:^|(?<=[\W_]))(?:(?:cd|dis[ck])[\s_.-]*\d+|\d+[\s_.-]*(?:cd|dis[ck]))(?![^\W_])', re.IGNORECASE)


def fold(text) -> str:
    """As the full-text index compares: no case, no accents"""
    plain = unicodedata.normalize('NFKD', text or '')
    return ''.join(c for c in plain if not unicodedata.combining(c)).casefold()


def words_of(text) -> list:
    return re.findall(r'[^\W_]+', text or '')


def song_name(song) -> str:
    """The title, or the file's name for a song without one"""
    return song['title'] or (song['file'] or '').rpartition('/')[2]


def copy_folder(file: str) -> str:
    """The folder a song's copy of its album is in. The discs of one set count as one folder."""
    parent, _, name = (file or '').rpartition('/')[0].rpartition('/')
    # "CD1 - Day" is a disc whatever it is called; "Album (Disc 1)" is a disc of "Album ()"
    return parent if _DISC.match(name) else f"{parent}/{_DISC.sub('', name, count=1)}"


def album_copies(songs: List) -> Tuple[List, int]:
    """Of the songs of one album: those to add, and how many copies of the album there are.

    A folder with half of the fullest folder's titles or more is a second copy, and then only the fullest is
    added. Without one everything is, except folders of which half or more is there already."""
    folders = {}
    for s in songs:
        name = song_name(s)
        folders.setdefault(copy_folder(s['file']), []).append(''.join(words_of(fold(name))) or name.strip().casefold())
    # Most titles; then nothing twice in it; then any, but always the same
    ranked = sorted(folders, key=lambda f: (-len(set(folders[f])), len(folders[f]), f))
    if not ranked:
        return songs, 1
    best = set(folders[ranked[0]])
    copies = sum(len(best & set(folder)) * 2 >= len(best) for folder in folders.values())
    kept, there = {ranked[0]}, set(best)
    if copies == 1:
        for f in ranked[1:]:
            own = set(folders[f])
            if len(own & there) * 2 < len(own):
                kept.add(f)
                there |= own
    return [s for s in songs if copy_folder(s['file']) in kept], copies


def one_copy(songs: Iterable) -> Iterator:
    """The songs, without the further copies of an album (see album_copies). `songs` need artist, album,
    title and file, and each album's together.

    The page has the same rule in frontend/offline/album-copies.js; both are tested with
    tests/harness/album-copies.json."""
    for (_, album), group in groupby(songs, key=lambda s: (s['artist'], s['album'])):
        yield from album_copies(list(group))[0] if album else group


def prefix_range(column: str, text: str) -> Tuple[str, List]:
    """The condition and parameters for "starts with `text`". Not LIKE: that ignores case, so /Rock took
    /rock along, reads _ and % as wildcards, and can not use the index."""
    return f"{column} >= ? AND {column} < ?", [text, text + chr(0x10FFFF)]


def fts_words(text: str) -> str:
    """The FTS5 query for the words of a text, the last perhaps unfinished; '' without a word. In quotes: a bare OR is an
    operator there, and nothing before the * an error"""
    words = words_of(text)
    return ' '.join(f'"{w}"' for w in words) + '*' if words else ''


def words_sql(text: str) -> Tuple[str, List]:
    """For a text that parse_query() can not read: the songs with its words. Without a word that is none, never all."""
    words = fts_words(text)
    return ("uuid IN (SELECT uuid FROM songs_fts WHERE songs_fts MATCH ?)", [words]) if words else ("1=0", [])


def filter_sql(query: str, user_id: Optional[str]) -> Tuple[str, List]:
    """The WHERE clause and parameters for a query, whether it can be read or not. user_id, whose tags and playlists count,
    has no default: left out, `in:` and `tag:` would find too little without a word"""
    try:
        return build_sql(parse_query(query), user_id)
    except Exception:
        return words_sql(query)


# AI search analysis functions

@dataclass
class AISearchInfo:
    """Information about AI search components in a query."""
    has_ai: bool
    text_prompts: List[str]  # List of ai:prompt values
    subqueries: List[ASTNode]  # List of ai(subquery) AST nodes
    context_ast: Optional[ASTNode]  # Non-AI portion of the AST for context
    # Compound search support: track positive/negative terms separately
    positive_texts: List[str] = None  # Positive ai:prompt values
    negative_texts: List[str] = None  # Negated ai:prompt values (NOT ai:x or -ai:x)
    positive_subqueries: List[ASTNode] = None  # Positive ai(subquery)
    negative_subqueries: List[ASTNode] = None  # Negated ai(subquery)

    def __post_init__(self):
        if self.positive_texts is None:
            self.positive_texts = []
        if self.negative_texts is None:
            self.negative_texts = []
        if self.positive_subqueries is None:
            self.positive_subqueries = []
        if self.negative_subqueries is None:
            self.negative_subqueries = []

    @property
    def has_compound_terms(self) -> bool:
        """Check if there are negative terms (indicating compound query)."""
        return len(self.negative_texts) > 0 or len(self.negative_subqueries) > 0


def extract_ai_info(ast: ASTNode) -> AISearchInfo:
    """
    Extract AI search information from an AST.

    Returns an AISearchInfo object containing:
    - has_ai: Whether any AI search nodes are present
    - text_prompts: List of text prompts from ai:prompt syntax
    - subqueries: List of subquery ASTs from ai(subquery) syntax
    - context_ast: The non-AI portion of the AST (for filtering context)
    - positive_texts/negative_texts: For compound search support
    - positive_subqueries/negative_subqueries: For compound search support
    """
    text_prompts = []
    subqueries = []
    positive_texts = []
    negative_texts = []
    positive_subqueries = []
    negative_subqueries = []

    def collect_ai_nodes(node: ASTNode, negated: bool = False):
        """Recursively collect AI nodes, tracking negation state."""
        if isinstance(node, AITextSearch):
            text_prompts.append(node.prompt)
            if negated:
                negative_texts.append(node.prompt)
            else:
                positive_texts.append(node.prompt)
        elif isinstance(node, AISubquerySearch):
            subqueries.append(node.subquery)
            if negated:
                negative_subqueries.append(node.subquery)
            else:
                positive_subqueries.append(node.subquery)
        elif isinstance(node, AndNode):
            collect_ai_nodes(node.left, negated)
            collect_ai_nodes(node.right, negated)
        elif isinstance(node, OrNode):
            collect_ai_nodes(node.left, negated)
            collect_ai_nodes(node.right, negated)
        elif isinstance(node, NotNode):
            # Flip the negation state for children
            collect_ai_nodes(node.child, not negated)

    def remove_ai_nodes(node: ASTNode) -> Optional[ASTNode]:
        """Remove AI nodes from AST, returning the non-AI portion."""
        if isinstance(node, (AITextSearch, AISubquerySearch)):
            return None
        elif isinstance(node, AndNode):
            left = remove_ai_nodes(node.left)
            right = remove_ai_nodes(node.right)
            if left is None and right is None:
                return None
            elif left is None:
                return right
            elif right is None:
                return left
            else:
                return AndNode(left, right)
        elif isinstance(node, OrNode):
            left = remove_ai_nodes(node.left)
            right = remove_ai_nodes(node.right)
            if left is None and right is None:
                return None
            elif left is None:
                return right
            elif right is None:
                return left
            else:
                return OrNode(left, right)
        elif isinstance(node, NotNode):
            child = remove_ai_nodes(node.child)
            if child is None:
                return None
            return NotNode(child)
        else:
            # FieldCondition, TextSearch - keep as is
            return node

    collect_ai_nodes(ast)
    context_ast = remove_ai_nodes(ast)

    return AISearchInfo(
        has_ai=bool(text_prompts or subqueries),
        text_prompts=text_prompts,
        subqueries=subqueries,
        context_ast=context_ast,
        positive_texts=positive_texts,
        negative_texts=negative_texts,
        positive_subqueries=positive_subqueries,
        negative_subqueries=negative_subqueries
    )


def get_stable_seed(query: str) -> int:
    """Generate a stable random seed from query string for deterministic sampling."""
    import hashlib
    return int(hashlib.md5(query.encode()).hexdigest()[:8], 16)


def sample_uuids(uuids: List[str], count: int, seed: int) -> List[str]:
    """Sample UUIDs with a stable random seed for deterministic results."""
    import random
    if len(uuids) <= count:
        return uuids
    rng = random.Random(seed)
    return rng.sample(uuids, count)


def build_uuid_constraint(uuids: List[str]) -> Tuple[str, List]:
    """Build SQL constraint for a list of UUIDs."""
    if not uuids:
        return "1=0", []  # No results
    placeholders = ','.join(['?'] * len(uuids))
    return f"uuid IN ({placeholders})", list(uuids)
