# The scene assets of the client: `.x`, `.xet` and the KOG containers

This note describes the file formats of the 3D assets that ship with
`x2.exe`.  Everything here was recovered from the assets themselves, from
the Hex-Rays listing of `data/x2.exe` and from the template registry that
`data/d3dx9_43.dll` carries.

The tools that read the formats live next to this note:

| tool | what it does |
| --- | --- |
| `tools/xof.py` | reads the KOG `xof` container |
| `tools/xof_inflate.py` | the permissive inflate of the container |
| `tools/xfile.py` | reads the **binary** `.x` stream and decodes its values |
| `tools/xfile_text.py` | reads the **text** `.x` stream |
| `tools/xfile_scan.py` | parses the whole corpus and checks the invariants |

---

## 1. The `xof` container

Every `.x` and `.y` asset of the client starts with a sixteen byte header

    0x00  char[16]  "xof " + major + minor + encoding + float size

The shipped files use three variants:

| magic | count | meaning |
| --- | --- | --- |
| `xof 0303bzip0032` | 15,506 | the KOG container — inflate it and read the binary stream |
| `xof 0303bin 0032` | 4 | a plain binary stream |
| `xof 0303txt 0032` | 101 | the same stream in the text encoding |

`0032` and `0064` are the size of the floats (32 or 64 bit).  The
container itself is

    0x00  char[16]  the magic
    0x10  uint32    the size of the uncompressed file
    0x14  blocks[]  uint16 uncompressed size
                    uint16 compressed size (the DEFLATE stream is two bytes shorter)
                    uint16 the marker 0x4B43 ("CK")
                    bytes  the raw DEFLATE stream (zlib wbits = -15)

Every block is an independent DEFLATE stream that uses the output of the
previous block as its preset dictionary.  The KOG compressor emits "stored"
(uncompressed) DEFLATE blocks without the `NLEN` complement field, which
zlib rejects with "invalid stored block lengths"; 21 of the shipped
containers need the permissive decoder of `tools/xof_inflate.py`.

The inflated data starts with the same sixteen byte magic again, so the
original file is *magic + payload*.

---

## 2. The binary `.x` stream

The payload is the binary encoding of the DirectX `.x` format — the
tokenized twin of the text format Microsoft documented for DirectX 3.0.
The token numbers are the published ones:

| token | value | token | value | token | value |
| --- | --- | --- | --- | --- | --- |
| `NAME` | 1 | `OBRACE` | 10 | `SEMICOLON` | 20 |
| `STRING` | 2 | `CBRACE` | 11 | `TEMPLATE` | 31 |
| `INTEGER` | 3 | `OPAREN` | 12 | `WORD` | 40 |
| `GUID` | 5 | `CPAREN` | 13 | `DWORD` | 41 |
| `INTEGER_LIST` | 6 | `OBRACKET` | 14 | `FLOAT` | 42 |
| `FLOAT_LIST` | 7 | `CBRACKET` | 15 | `DOUBLE` | 43 |
| | | `OANGLE` | 16 | `CHAR` | 44 |
| | | `CANGLE` | 17 | `UCHAR` | 45 |
| | | `DOT` | 18 | `SWORD` | 46 |
| | | `COMMA` | 19 | `SDWORD` | 47 |
| | | | | `VOID` | 48 |
| | | | | `LPSTR` | 49 |
| | | | | `UNICODE` | 50 |
| | | | | `CSTRING` | 51 |
| | | | | `ARRAY` | 52 |

The record bearing tokens are followed by their data: a `DWORD` count and
then the payload (`NAME` and `STRING` carry a byte string, `GUID` sixteen
bytes, `INTEGER_LIST` `DWORD`s, `FLOAT_LIST` floats of the size the header
announces).

The grammar is

    file     := header (template | object)*
    template := TOKEN_TEMPLATE TOKEN_NAME name TOKEN_OBRACE
                TOKEN_GUID guid parts TOKEN_CBRACE
    object   := identifier name? TOKEN_OBRACE guid? parts TOKEN_CBRACE

and the shipped files put all template *definitions* first, followed by the
data objects that instantiate them.  The definitions use the standard
Microsoft template names and GUIDs, so the files are readable by the
official `D3DXLoadMeshFromXInMemory` as well.

### 2.1 The aggregation of the values

The writer packs the values of an object into the largest possible lists:

* consecutive members of the same primitive class share one
  `TOKEN_INTEGER_LIST` or `TOKEN_FLOAT_LIST`;
* an array of templates is flattened — the values of the elements follow
  each other without a repetition of the member that gives the size of an
  inner array.

`tools/xfile.py` reverses that with the template registry of the file
itself, so every value can be named.  A `Mesh` for instance is stored as

    INTEGER_LIST [nVertices]
    FLOAT_LIST   [3 * nVertices]        the vertices
    INTEGER_LIST [nFaces, the face indices]
    ...

and the decoder hands back `nVertices`, `vertices`, `nFaces` and `faces`.

### 2.2 The templates of the corpus

24 templates and 56 members are used by the 15,510 binary files:

| template | members |
| --- | --- |
| `Frame` | open (`[...]`) — the children are the scene graph |
| `Matrix4x4` | `array FLOAT matrix[16]` |
| `FrameTransformMatrix` | `Matrix4x4 frameMatrix` |
| `Vector` | `FLOAT x, y, z` |
| `MeshFace` | `DWORD nFaceVertexIndices`, `array DWORD faceVertexIndices[nFaceVertexIndices]` |
| `Mesh` | `DWORD nVertices`, `array Vector vertices[nVertices]`, `DWORD nFaces`, `array MeshFace faces[nFaces]`, open |
| `MeshNormals` | `DWORD nNormals`, `array Vector normals[nNormals]`, `DWORD nFaceNormals`, `array MeshFace faceNormals[nFaceNormals]` |
| `Coords2d` | `FLOAT u, v` |
| `MeshTextureCoords` | `DWORD nTextureCoords`, `array Coords2d textureCoords[nTextureCoords]` |
| `ColorRGBA` | `FLOAT red, green, blue, alpha` |
| `ColorRGB` | `FLOAT red, green, blue` |
| `Material` | `ColorRGBA faceColor`, `FLOAT power`, `ColorRGB specularColor`, `ColorRGB emissiveColor`, open |
| `MeshMaterialList` | `DWORD nMaterials`, `DWORD nFaceIndexes`, `array DWORD faceIndexes[nFaceIndexes]`, `[Material]` |
| `TextureFilename` | `STRING filename` |
| `VertexDuplicationIndices` | `DWORD nIndices`, `DWORD nOriginalVertices`, `array DWORD indices[nIndices]` |
| `XSkinMeshHeader` | `WORD nMaxSkinWeightsPerVertex`, `WORD nMaxSkinWeightsPerFace`, `WORD nBones` |
| `SkinWeights` | `STRING transformNodeName`, `DWORD nWeights`, `array DWORD vertexIndices[nWeights]`, `array FLOAT weights[nWeights]`, `Matrix4x4 matrixOffset` |
| `AnimTicksPerSecond` | `DWORD AnimTicksPerSecond` |
| `Animation` | open |
| `AnimationSet` | `[Animation]` |
| `FloatKeys` | `DWORD nValues`, `array FLOAT values[nValues]` |
| `TimedFloatKeys` | `DWORD time`, `FloatKeys tfkeys` |
| `AnimationKey` | `DWORD keyType`, `DWORD nKeys`, `array TimedFloatKeys keys[nKeys]` |
| `FVFData` | the flexible vertex format of the client |

Three object types appear in the corpus: `Frame` (the scene graph),
`AnimationSet` and `AnimTicksPerSecond`.

### 2.3 The text encoding

101 files use the text encoding, which is the readable form of the same
grammar:

    template Frame {
     <3d82ab46-62da-11cf-ab39-0020af71e433>
     [...]
    }

    template Mesh {
     <3d82ab44-62da-11cf-ab39-0020af71e433>
     DWORD nVertices;
     array Vector vertices[nVertices];
     DWORD nFaces;
     array MeshFace faces[nFaces];
     [...]
    }

The text files confirm the binary ones: both name the same 24 templates
with the same GUIDs and the same members.  `tools/xfile_text.py` reads
them.

---

## 3. `KSM ` — the skinned meshes

712 `.x` assets do not use the `.x` format at all; they start with `KSM `
and are read by
`CKTDXDeviceXSkinMesh::CMultiAnimAllocateHierarchy::Load`
(`sub_4D8830`, `data/x2.exe.c:172423`).

    0x00  char[4]  "KSM "
    0x04  uint32    the version, 0x200
    0x08  uint32    ?
    0x0C  float     the centre of the bounding sphere, x
    0x10  float     the centre of the bounding sphere, y
    0x14  float     the centre of the bounding sphere, z
    0x18  float     the radius of the bounding sphere
    0x1C  uint32    the number of bones, at most 255
    0x20  bones[]   84 bytes each

and a bone record is

    0x00  uint32    the offset of the name of the bone, 0 when it has none
    0x04  float[16] the inverse bind matrix
    0x44  float     ?
    0x48  uint32    an offset into the vertex data
    0x4C  int32     ?
    0x50  int32     the parent bone, -1 for the root

The name of a bone is a `DWORD` length followed by that many bytes
("Scene_Root", "Body2", "Body", …).

---

## 4. `KME ` — the effect meshes

253 `.y` assets start with `KME ` and are read by `sub_4D9F50`
(`data/x2.exe.c:173622`).

    0x00  char[4]  "KME "
    0x04  uint32    the version, 0x200
    0x08  uint32    338
    0x0C  uint32    ?
    0x10  uint32    ?
    ...
    0x3C  float[16] the matrix of the object
    ...            the position and the texture file names

---

## 5. `.XET` — the animated texture scripts

The 2,279 `.xet` assets are not binary at all: they are **Lua sources**
that drive the texture animation of the client.  They document the API of
the XET device:

    g_pAniData = g_pXET:AddAniData( "Wait" )
    g_pAniData:SetTexChangeEvent( D3DXVECTOR2(0.10, 0.11),
                                  "ELSWORD_BASIC_FACE.TGA",
                                  "ELSWORD_BASIC_FACE_EYECLOSE1.TGA" )

    g_pTestCollisionData = g_pXET:CreateCollisionData( "TestCollisionData",
                                                        COLLISION_TYPE["CT_LINE"],
                                                        false )
    g_pTestCollisionData:SetPoint1( "frameName", D3DXVECTOR3(0,0,0) )
    g_pTestCollisionData:SetPoint2( "frameNameLineEnd", D3DXVECTOR3(0,0,0) )

The collision part is commented out in every shipped script.

---

## 6. `CKTDXCollision::CollisionData`

`SetPoint1` (`sub_47A150`) and `SetPoint2` (`sub_47A220`) write the two
ends of a collision segment.  The machine code proves the layout:

| offset | content |
| --- | --- |
| `+0x24` | the `std::wstring` with the name of the first point (size `+0x34`, capacity `+0x38`) |
| `+0x40` | the `std::wstring` with the name of the second point (size `+0x50`, capacity `+0x54`) |
| `+0x74` | the first point, three `DWORD`s |
| `+0x78` | |
| `+0x7C` | |
| `+0x80` | the second point, three `DWORD`s |
| `+0x84` | |
| `+0x88` | |

`tools/verify_machine_code.py` checks the eleven instructions that carry
this layout.

---

## 7. How this was verified

* `tools/xfile_scan.py` parses all 15,510 binary files and checks that
  **no value is left over** — every number of every list belongs to a
  member of a template — and that the number of elements of every array
  agrees with the count its template announces.  The corpus has **zero**
  violations; the inventory is written to `analysis/xfile_inventory.json`.
* The 101 text files name the same templates with the same GUIDs and the
  same members as the binary ones.
* The template registry of `data/d3dx9_43.dll` (raw offset `0x1C9D78`)
  is a binary `.x` stream with the same header and the same grammar, so
  the official Microsoft runtime reads the very same format.
