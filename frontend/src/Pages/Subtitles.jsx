import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { DndProvider } from "react-dnd";
import { HTML5Backend } from "react-dnd-html5-backend";
import Select from "react-select";
import IconButton from "@mui/material/IconButton";
import EditIcon from "@mui/icons-material/Edit";

import "./PagesCSS/Subtitle.css";

import { Search } from "../Layout/Search";
import { DM_NONE, DM_SUBTITLES, DM_QUESTIONS, DM_KARAOKE } from "../Utils/Const";
import { GetBookmarks, GetBookmarkPresets, CreateBookmarkPreset, DeleteBookmarkPreset, UpdateBookmarks, ReorderBookmarks, moveBookmark, setActivePreset } from "../Redux/BookmarksSlice";
import EventDropdown from "../Components/EventDropdown";
import { GetSlides, clearSlices } from "../Redux/SlidesSlice";
import DraggableItem from "../Components/DraggableItem";
import Preview from "../Components/Preview";
import QuestionMessage from "../Components/QuestionMessage";
import { getSubtitleMqttTopic, getQuestionMqttTopic, useDeepMemo } from "../Utils/Common";
import { publishDisplyNoneMqttMessage, publishQuestion, publishSubtitle, restoreKaraoke } from "../Utils/UseMqttUtils";
import {
  setLiveModeEnabled,
  setSubtitlesDisplayMode,
  setMqttSelectedSlide,
} from "../Redux/MQTT/mqttSlice";
import { Virtuoso } from 'react-virtuoso';
import { updateMergedUserSettings, updateSettingsInternal } from "../Redux/UserSettingsSlice";
import { Slide } from "../Components/Slide";
import { Edit } from "../Components/Edit";

const Subtitles = () => {
  const btnSubtitlesRef = React.createRef();
  const btnQuestionsRef = React.createRef();
  const btnNoneRef = React.createRef();
  const btnKaraokeRef = useRef();
  const virtualRef = useRef();

  const dispatch = useDispatch();

  const [editSlideId, setEditSlideId] = useState("");
  const [searchSlide, setSearchSlide] = useState("");
  const [allBookmarks, setAllBookmarks] = useState(false);
  const [showGreenToasts, setShowGreenToasts] = useState(false);
  const { slides } = useSelector((state) => state.slides);
  const maxSlideIndex = slides.length ? slides[slides.length - 1].order_number : 0;

	const { bookmarks: rawBookmarks, presets: bookmarkPresets, activePreset } = useSelector((state) => state.bookmarks);
	// Content-stable identity: bookmark refetches return new arrays with equal content.
	const bookmarks = useDeepMemo(rawBookmarks);
  // "All bookmarks" search: hits from every bookmarked file.
  const searchAll = allBookmarks && searchSlide.length >= 2 && bookmarks.length > 0;
  const bookmarkFilesKey = searchAll ? bookmarks.map((bookmark) => bookmark.file_uid).sort().join(",") : "";

  const {
    // Selected slide and file from bookmarks.
    // Showing slides on the center.
    selected_slide_id: userSelectedSlideId,
    selected_file_uid: userSelectedFileUID,

    broadcast_language_code: language,
    broadcast_program_code: channel,
  } = useSelector((state) => state.userSettings.userSettings);
  // Selected subtitle slide by user in the center column.
  const selectedUserSubtitleSlide = slides.find((slide) => slide.ID === userSelectedSlideId);

  const {
    subtitlesDisplayMode,
    mqttTopics,
    mqttMessages,
    isLiveModeEnabled,
    isOnAir,
  } = useSelector((state) => state.mqtt);

  const subtitleTopic = getSubtitleMqttTopic(channel, language);
  const subscribed = mqttTopics[subtitleTopic];
  console.log('Subscribed', subtitleTopic, mqttTopics, subscribed);

  // Immidiate gate keeper to block parallel updates.
  const canUpdateSelectedSlide = useRef(true);
  // targetSlide: a slide object, e.g. a hit from another bookmarked file (order numbers repeat across files).
  const updateSelectedSlide = useCallback((newSelectedSlideOrderNum, targetSlide) => {
    if (!canUpdateSelectedSlide.current) {
      return;
    }
    canUpdateSelectedSlide.current = false;

    if (newSelectedSlideOrderNum < 0) {
      newSelectedSlideOrderNum = 0;
    } else if (newSelectedSlideOrderNum > maxSlideIndex) {
      newSelectedSlideOrderNum = maxSlideIndex;
    }

    const targetSlideObj = targetSlide || slides.find((key) => key?.order_number === newSelectedSlideOrderNum);
    if (targetSlideObj) {
      setSearchSlide("");
      const selected = { selected_slide_id: targetSlideObj.ID, selected_file_uid: targetSlideObj.file_uid };
      dispatch(updateSettingsInternal(selected));
      publishSubtitle(targetSlideObj, mqttMessages, channel, language, subtitlesDisplayMode);
      Promise.all([
        dispatch(setMqttSelectedSlide(targetSlideObj)),
        dispatch(updateMergedUserSettings(selected)),
        dispatch(UpdateBookmarks({
          bookmarks: [{
            file_uid: targetSlideObj.file_uid,
            slide_id: targetSlideObj.ID,
          }],
          language,
          channel,
          preset: activePreset,
          update: true,
        })).then(() => {
          return dispatch(GetBookmarks({ language, channel, preset: activePreset }));
        }),
      ]).then(() => {
        canUpdateSelectedSlide.current = true;
      });
    }
  }, [slides, maxSlideIndex, dispatch, language, mqttMessages, subtitlesDisplayMode, channel, activePreset]);

  const handleChange = (selectedOption) => {
    const inputValue = +selectedOption?.label - 1;
    updateSelectedSlide(inputValue);
  };

  const handleKeyPress = useCallback( (event) => {
    if (editSlideId || searchAll || !slides || slides.length === 0) {
      return;
    }

    let currentIndex = slides.findIndex(
      (slide) => selectedUserSubtitleSlide && slide.order_number === selectedUserSubtitleSlide.order_number
    );

    if (currentIndex === -1) {
      console.warn("handleKeyPress: Current slide not found in slides");
      return;
    }

    let newIndex = currentIndex;
    if (event.keyCode === 40) {
      // Navigate down (next slide by index)
      newIndex = Math.min(currentIndex + 1, slides.length - 1);
      event.preventDefault();
      event.stopPropagation();
    }

    if (event.keyCode === 38) {
      // Navigate up (previous slide by index)
      newIndex = Math.max(currentIndex - 1, 0);
      event.preventDefault();
      event.stopPropagation();
    }

    if (newIndex !== currentIndex) {
      const newSlide = slides[newIndex];
      if (newSlide) {
        updateSelectedSlide(newSlide.order_number, newSlide);
      }
    }
  }, [slides, editSlideId, searchAll, updateSelectedSlide, selectedUserSubtitleSlide]);

  useEffect(() => {
    // add event listener when the component mounts
    window.addEventListener("keydown", handleKeyPress);

    // remove event listener when the component unmounts
    return () => {
      window.removeEventListener("keydown", handleKeyPress);
    };
  }, [handleKeyPress]);

  useEffect(() => {
    if (language && channel) {
      dispatch(GetBookmarkPresets({ language, channel }));
    }
  }, [dispatch, language, channel]);

  useEffect(() => {
		if (!editSlideId) {
			dispatch(GetBookmarks({ language, channel, preset: activePreset }));
		}
  }, [editSlideId, dispatch, language, channel, activePreset]);

  // Depend on membership, not the bookmarks array: reordering bookmarks
  // (drag & drop) must not refetch the selected file's slides.
  const selectedFileBookmarked = !!userSelectedFileUID &&
    bookmarks.some((bookmark) => bookmark.file_uid === userSelectedFileUID);
  useEffect(() => {
    if (!editSlideId) {
      if (searchAll || selectedFileBookmarked) {
        const request = dispatch(GetSlides({
          file_uid: searchAll ? bookmarkFilesKey.split(",") : userSelectedFileUID,
          keyword: searchSlide,
          reset: true,
          all: true,
          language,
          channel,
        }));
        return () => request.abort(); // The newest search wins.
      } else {
        dispatch(clearSlices());
      }
    }
  }, [language, channel, editSlideId, searchSlide, userSelectedFileUID, dispatch, selectedFileBookmarked, searchAll, bookmarkFilesKey]);
  // Hits in the order of the bookmarks list.
  const listSlides = useMemo(() => {
    if (!searchAll) return slides;
    const rank = Object.fromEntries(bookmarks.map((bookmark, i) => [bookmark.file_uid, i]));
    return slides.filter((slide) => slide.file_uid in rank).sort((a, b) => rank[a.file_uid] - rank[b.file_uid]);
  }, [slides, searchAll, bookmarks]);

  // Dragging reorders locally; the single backend call happens on drop.
  const moveCard = (fromIndex, toIndex) => dispatch(moveBookmark({ from: fromIndex, to: toIndex }));
  const handleReorderEnd = () => {
    dispatch(ReorderBookmarks()).then((r) => {
      if (r.error) dispatch(GetBookmarks({ language, channel, preset: activePreset, read_after_write: true }));
    });
  };

  function questionsBtnOnClick(evt) {
    evt.target.classList.add("btn-success");
    btnSubtitlesRef.current.classList.remove("btn-success");
    btnNoneRef.current.classList.remove("btn-success");
    btnKaraokeRef.current.classList.remove("btn-success");
    dispatch(setSubtitlesDisplayMode(DM_QUESTIONS));
    const questionMqttTopic = getQuestionMqttTopic(channel, language);
    publishQuestion(mqttMessages[questionMqttTopic] || {}, mqttMessages, channel, language, DM_QUESTIONS, false, "mode_change");
  }

  function subtitlesBtnOnClick(evt) {
    evt.target.classList.add("btn-success");
    btnQuestionsRef.current.classList.remove("btn-success");
    btnNoneRef.current.classList.remove("btn-success");
    btnKaraokeRef.current.classList.remove("btn-success");
    dispatch(setSubtitlesDisplayMode(DM_SUBTITLES));
    publishSubtitle(selectedUserSubtitleSlide, mqttMessages, channel, language, DM_SUBTITLES, false, "mode_change");
  }

  function noneBtnOnClick(evt) {
    evt.target.classList.add("btn-success");
    btnSubtitlesRef.current.classList.remove("btn-success");
    btnQuestionsRef.current.classList.remove("btn-success");
    btnKaraokeRef.current.classList.remove("btn-success");
    dispatch(setSubtitlesDisplayMode(DM_NONE));
    publishDisplyNoneMqttMessage(mqttMessages, channel, language);
  }

  function karaokeBtnOnClick(evt) {
    evt.target.classList.add("btn-success");
    btnSubtitlesRef.current.classList.remove("btn-success");
    btnQuestionsRef.current.classList.remove("btn-success");
    btnNoneRef.current.classList.remove("btn-success");
    dispatch(setSubtitlesDisplayMode(DM_KARAOKE));
    restoreKaraoke(mqttMessages, channel);
  }

  useEffect(() => {
    const index = listSlides.findIndex((item) => item.ID === userSelectedSlideId);
    if (index > -1) {
      setTimeout(() => {
        virtualRef.current?.scrollToIndex({
          index: Math.max(0, index-1),
          behavior: "smooth",
          block: "center",
        });
      }, 300);
    }
  }, [listSlides, userSelectedSlideId]);

  const Row = (index) => {
    const slide = listSlides[index];
    return (
      <div
        key={`slide_${slide.ID}`}
        id={`slide_${slide.ID}`}
        source-uid={slide.source_uid}
        onClick={() => updateSelectedSlide(slide.order_number, slide)}
        className={`box-content d-flex cursor-pointer ${userSelectedSlideId === slide.ID ? "activeSlide" : ""}`}
      >
        <div className={"outline" + (userSelectedSlideId  === slide.ID ? " active" : "")}></div>
        {searchAll && <div className="source-path text-truncate" style={{ zIndex: 2, top: 0, right: 40 }}>{slide.slide_source_path}</div>}
        <Slide
          content={slide.slide}
          isLtr={slide.left_to_right}
          searchKeyword={searchSlide}
          isQuestion={slide.slide_type === "question"}
          renderer={slide.renderer}
        />
        <span className="order-number">{`${
          slide?.languages.length > 1
            ? slide?.languages[+index % slide?.languages.length]
            : slide?.languages[0]
        } ${+slide.order_number + 1}`}</span>
        {slide.file_uid === userSelectedFileUID && <IconButton
          className="edit-slide-button"
          onClick={(event) => {
            event.stopPropagation();
            setEditSlideId(slide.ID);
          }}
        >
          <EditIcon />
        </IconButton>}
      </div>
    );
  };

  const openGreenScreen = () => {
    const popupFeatures = [
      'fullscreen=yes',
      'popup=1',
      'menubar=0',
      'toolbar=0',
      'location=0',
      'resizable=0',
      'scrollbars=0',
      'status=0',
      'width=720',
      'height=410',
      'left=200',
      'top=200',
    ].join(',');
    window.open(`/green-window?toasts=${showGreenToasts ? 1 : 0}`, '_blank', popupFeatures);
  };

  return (
    <>
      {editSlideId && <Edit fileUid={userSelectedFileUID} slideId={editSlideId} handleClose={() => setEditSlideId("")} />}
      {!editSlideId && <div className="body-content d-flex ">
        <div className="left-section row">
          <div className="innerhead d-flex justify-content-between subtitle-header">
						<Search 
              search={searchSlide}
              searchChanged={setSearchSlide}>
              <label className="d-flex align-items-center text-nowrap" title="Search in all bookmarks, not only the open file">
                <input
                  type="checkbox"
                  className="me-1"
                  style={{ width: "auto", padding: 0 }}
                  checked={allBookmarks}
                  disabled={!bookmarks.length}
                  onChange={(e) => setAllBookmarks(e.target.checked)}
                />
                <i className="bi bi-bookmarks" />
              </label>
            </Search>
            <div
              className="btn-group"
              role="group"
              aria-label="Basic mixed styles example"
            >
              <button
                className={`live-button btn ${isLiveModeEnabled ? "btn-danger" : "btn-outline-danger"}`}
                onClick={() => dispatch(setLiveModeEnabled(!isLiveModeEnabled))}
              >
                {isLiveModeEnabled ? "Live: ON" : "Live: OFF"}
              </button>
              <button
                ref={btnSubtitlesRef}
                disabled={!isLiveModeEnabled || !subscribed}
                id="btnSubtitles"
                type="button"
                className={`btn sources-mod${
                  subtitlesDisplayMode === "subtitles"
                    ? " btn-success display-mod-selected"
                    : ""
                }`}
                onClick={(evt) => subtitlesBtnOnClick(evt)}
              >
                Subtitles
              </button>
              <button
                ref={btnQuestionsRef}
                disabled={!isLiveModeEnabled || !subscribed}
                id="btnQuestions"
                type="button"
                className={`btn questions-mod${
                  subtitlesDisplayMode === "questions"
                    ? " btn-success display-mod-selected"
                    : ""
                }`}
                onClick={(evt) => questionsBtnOnClick(evt)}
              >
                Questions
              </button>
              <button
                ref={btnKaraokeRef}
                disabled={!isLiveModeEnabled || !subscribed}
                id="btnKaraoke"
                type="button"
                className={`btn karaoke-mod${
                  subtitlesDisplayMode === DM_KARAOKE
                    ? " btn-success display-mod-selected"
                    : ""
                }`}
                onClick={(evt) => karaokeBtnOnClick(evt)}
              >
                Karaoke
              </button>
              <button
                ref={btnNoneRef}
                disabled={!isLiveModeEnabled || !subscribed}
                id="btnNone"
                type="button"
                className={`btn none-mod${
                  subtitlesDisplayMode === "none"
                    ? " btn-success display-mod-selected"
                    : ""
                }`}
                onClick={(evt) => noneBtnOnClick(evt)}
              >
                None
              </button>
            </div>
            <div className="right-sec">
              <div
                className="btn-group"
                role="group"
                aria-label="Basic mixed styles example"
              ></div>
              <input
                type="checkbox"
                checked={showGreenToasts}
                onChange={(e) => setShowGreenToasts(e.target.checked)}
                title="Show MQTT toasts on the green window (console.log always logs)"
                style={{ marginRight: 6 }}
              />
              <button
                type="button"
                onClick={() => openGreenScreen()}
                className="btn btn-tr"
                style={{ color: "green"}}
                disabled={!subscribed || !isLiveModeEnabled}
              >
                Green Window
              </button>
              <button
                type="button"
                onClick={() => setEditSlideId(userSelectedSlideId)}
                className="btn btn-tr"
                disabled={!slides?.length || !selectedUserSubtitleSlide}
              >
                Edit Subtitle
              </button>
            </div>
          </div>

          <div className="tab-sec">
            <div className="top-tab">
              <ul className="nav nav-tabs " id="myTab" role="tablist"></ul>
            </div>

            <div className="tab-content">
              <div
                className="tab-pane active"
                id="home"
                role="tabpanel"
                aria-labelledby="home-tab"
                tabIndex="0"
              >
                <div
                  id="bookContentCont"
                  className="slides-set overflow-y-auto"
                >
                  {listSlides.length > 0 && (
                    <div className="subtitles-virtual-slide">
                      <Virtuoso
                        ref={virtualRef}
                        totalCount={listSlides.length}
                        itemContent={Row}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          {!searchAll && <div className="d-flex justify-content-center align-items-center mt-2 paginationStyle">
            <i
              className={`bi bi-chevron-left me-1 cursor-pointer ${
                selectedUserSubtitleSlide?.order_number <= 0
                  ? "disablecolor"
                  : "custom-pagination"
              }`}
              onClick={() => {
                if (selectedUserSubtitleSlide?.order_number > 0) {
                  updateSelectedSlide(selectedUserSubtitleSlide?.order_number - 1);
                }
              }}
            >
              Back
            </i>
            <div className="custom-select-container">
              <Select
                menuPlacement="top"
                id="numberSelector"
                className="custom-select"
                styles={{
                  control: (provided, state) => ({
                    ...provided,
                    boxShadow: "none",
                    border: "none",
                    backgroundColor: "transparent",
                  }),
                  dropdownIndicator: (provided, state) => ({
                    ...provided,
                    display: "none",
                  }),
                  menuList: (provided, state) => ({
                    ...provided,
                    textAlign: "center",
                  }),
                  indicatorSeparator: (provided, state) => ({
                    ...provided,
                    display: "none",
                  }),
                }}
                value={
                  isNaN(+maxSlideIndex)
                    ? { value: "/", label: "- / -" }
                    : {
                        value: `${selectedUserSubtitleSlide?.order_number}/${+maxSlideIndex + 1}`,
                        label: `${selectedUserSubtitleSlide?.order_number + 1}/${+maxSlideIndex + 1}`,
                      }
                }
                onChange={handleChange}
                options={[...Array(maxSlideIndex)?.keys(), maxSlideIndex]?.map(
                  (index) => ({
                    label: index + 1,
                    value: `${index + 1}/${+maxSlideIndex + 1}`,
                  })
                )}
              />
              <div className="underline"></div>
            </div>
            <span
              onClick={() => {
                updateSelectedSlide(selectedUserSubtitleSlide?.order_number + 1);
              }}
              className={` cursor-pointer ${
                maxSlideIndex < selectedUserSubtitleSlide?.order_number
                  ? "disablecolor"
                  : "custom-pagination"
              }`}
            >
              Next{" "}
              <i
                className={`bi bi-chevron-right  cursor-pointer  ${
                  maxSlideIndex < selectedUserSubtitleSlide?.order_number
                    ? "disablecolor"
                    : "custom-pagination"
                }`}
              />
            </span>
          </div>}
        </div>

        <div className="right-section">
          <div className="first-sec">
            <span className={`badge on-air-badge ${isOnAir ? "on-air" : "off-air"}`}>
              {isOnAir ? "● ON AIR" : "● OFF AIR"}
            </span>
            <Preview />
          </div>
          <div className="book-mark whit-s overflow-auto">
            <div className="top-head">
              <h3>Bookmarks</h3>
              <EventDropdown
                events={bookmarkPresets}
                activeEvent={activePreset}
                onSelect={(ev) => dispatch(setActivePreset(ev))}
                onCreate={(name) => { dispatch(CreateBookmarkPreset({ channel, preset: name })); dispatch(setActivePreset(name)); }}
                onDelete={(ev) => dispatch(DeleteBookmarkPreset({ channel, language, preset: ev })).then(() => dispatch(GetBookmarks({ language, channel, preset: "" })))}
              />
            </div>
            <DndProvider backend={HTML5Backend}>
              <div>
                {bookmarks.length > 0 &&
                  bookmarks.map((bookmark, index) => (
                    <DraggableItem
                      key={bookmark.bookmark_id}
                      parentId={bookmark.id}
                      parentBookmarkId={bookmark.bookmark_id}
                      text={bookmark.bookmark_path}
                      parentBookmarkFileUid={bookmark.file_uid}
                      parentIndex={index}
                      moveCard={moveCard}
                      onDragEnd={handleReorderEnd}
                      parentSlideId={bookmark.slide_id}
                      bookmarkDeleted={(lsn = undefined) => dispatch(GetBookmarks({ language, channel, preset: activePreset, lsn }))}
                    />
                  ))}
              </div>
            </DndProvider>
          </div>

          <div className="Questions whit-s overflow-auto">
            <div className="top-head d-flex justify-content-between">
              <h3>Questions</h3>
            </div>
            <QuestionMessage></QuestionMessage>
          </div>
        </div>
      </div>}
    </>
  );
};

export default Subtitles;
